// Host-side tests of the ESP32 firmware core (calibration + job FSM) with a
// simulated clock and fake hardware. These are LOGIC tests, not hardware tests.
#include <stdio.h>
#include <string.h>
#include <math.h>
#include "calibration.h"
#include "job_controller.h"
#include "vectors.h"

using namespace mk;
static int failures = 0, passes = 0;
#define EXPECT(c, msg) do { if (c) passes++; else { failures++; printf("FAIL %s:%d %s\n", __FILE__, __LINE__, msg); } } while (0)

static bool runVec(const Vec& v, CalResult& r) {
  const double* a = v.a;
  if (!strcmp(v.fn, "waterVolumeFromTime")) r = waterVolumeFromTime(a[0], a[1]);
  else if (!strcmp(v.fn, "waterTimeFromVolume")) r = waterTimeFromVolume(a[0], a[1]);
  else if (!strcmp(v.fn, "powderMassFromRotations")) r = powderMassFromRotations(a[0], a[1]);
  else if (!strcmp(v.fn, "powderRotationsFromMass")) r = powderRotationsFromMass(a[0], a[1]);
  else if (!strcmp(v.fn, "motorTimeFromRotations")) r = motorTimeFromRotations(a[0], a[1]);
  else if (!strcmp(v.fn, "motorRotationsFromTime")) r = motorRotationsFromTime(a[0], a[1]);
  else if (!strcmp(v.fn, "flowFromTrial")) r = flowFromTrial(a[0], a[1]);
  else if (!strcmp(v.fn, "gramsPerRevFromTrial")) r = gramsPerRevFromTrial(a[0], a[1]);
  else if (!strcmp(v.fn, "rpmFromTrial")) r = rpmFromTrial(a[0], a[1]);
  else if (!strcmp(v.fn, "correctTemperature")) r = correctTemperature(a[0], a[1]);
  else if (!strcmp(v.fn, "loadCellFactor")) r = loadCellFactor(a[0], a[1], a[2]);
  else if (!strcmp(v.fn, "loadCellMass")) r = loadCellMass(a[0], a[1], a[2]);
  else if (!strcmp(v.fn, "stepperPulses") || !strcmp(v.fn, "stepperActualRotations")) {
    StepperPlan p = stepperPlan(a[0], a[1], a[2], a[3], a[4]);
    r = p.ok ? CalResult::good(!strcmp(v.fn, "stepperPulses") ? (double)p.pulses : p.actualRotations) : CalResult::bad(p.err);
  } else return false;
  return true;
}

struct FakeHal : Hal {
  uint64_t t = 1000;
  int64_t epoch = 1797000000000LL;
  bool out[3] = {false, false, false};
  bool autoOffArmed[3] = {false, false, false};
  uint32_t autoOffMs[3] = {0, 0, 0};
  uint64_t autoOffAt[3] = {0, 0, 0};
  bool estop = false, press = false, stuck = false;
  uint32_t stepTotal = 0, stepDone = 0; double stepHz = 0; bool stepRun = false; uint64_t stepStart = 0;
  bool scale = false; double grams = 0; bool tval = true; double temp = 24;
  int offCalls = 0;
  uint64_t nowMs() override { return t; }
  int64_t epochMs() override { return epoch ? epoch + (int64_t)t : 0; }
  void setOutput(Channel c, bool on, bool) override { out[c] = on; if (!on) offCalls++; }
  void armAutoOff(Channel c, uint32_t ms) override { autoOffArmed[c] = true; autoOffMs[c] = ms; autoOffAt[c] = t + ms; }
  void cancelAutoOff(Channel c) override { autoOffArmed[c] = false; }
  bool outputReadback(Channel c) override { return stuck ? true : out[c]; }
  int outputFeedback(Channel) override { return -1; }
  void stepperStart(uint32_t p, double hz, bool) override { stepTotal = p; stepDone = 0; stepHz = hz; stepRun = true; stepStart = t; }
  void stepperStop() override { stepRun = false; }
  uint32_t stepperDone() override { return stepDone; }
  bool stepperRunning() override { return stepRun; }
  bool estopActive() override { return estop; }
  bool confirmPressedEdge() override { bool p = press; press = false; return p; }
  bool scaleValid() override { return scale; }
  double scaleGrams() override { return grams; }
  bool tempValid() override { return tval; }
  double tempC() override { return temp; }
  // advance simulated time in 1 ms steps; hardware auto-off timer and stepper ISR emulated
  void advance(JobController& jc, uint32_t ms) {
    for (uint32_t i = 0; i < ms; i++) {
      t++;
      for (int c = 0; c < 3; c++) if (autoOffArmed[c] && t >= autoOffAt[c]) { out[c] = false; autoOffArmed[c] = false; }
      if (stepRun) { stepDone = (uint32_t)fmin((double)stepTotal, (double)(t - stepStart) * stepHz / 1000.0); if (stepDone >= stepTotal) stepRun = false; }
      jc.tick();
    }
  }
};

static StartRequest req(const char* id, Channel ch, Mode m, double v, int64_t ts) {
  StartRequest r{};
  strncpy(r.id, id, 32);
  r.ts = ts; r.ttl = 8000; r.ch = ch; r.mode = m; r.value = v; r.rpm = 0; r.reverse = false; r.trustedTime = true;
  return r;
}

int main() {
  // ---------- shared vectors
  for (int i = 0; i < NVEC; i++) {
    const Vec& v = VECTORS[i];
    CalResult r;
    if (!runVec(v, r)) { failures++; printf("FAIL unknown vector fn %s\n", v.fn); continue; }
    char m[160];
    if (v.isErr) { snprintf(m, sizeof m, "vector %d %s expected error %s got %s", i, v.fn, v.err, r.ok ? "ok" : calErrName(r.err)); EXPECT(!r.ok && !strcmp(calErrName(r.err), v.err), m); }
    else { snprintf(m, sizeof m, "vector %d %s expected %.12g got %.12g (%s)", i, v.fn, v.expect, r.value, calErrName(r.err)); EXPECT(r.ok && fabs(r.value - v.expect) <= v.tol, m); }
  }

  // ---------- 4 s water job with local confirmation: auto OFF accuracy
  {
    FakeHal h; JobController jc(h); jc.begin(false, "");
    const char* d;
    Ack a = jc.start(req("a1", CH_WATER1, Mode::TIME, 4.0, h.epochMs()), &d);
    EXPECT(a == Ack::ACCEPTED, "4 s water accepted");
    EXPECT(jc.status(CH_WATER1).st == JobState::AWAIT_CONFIRM, "waits for local confirm");
    EXPECT(!h.out[CH_WATER1], "output stays OFF before confirmation");
    h.advance(jc, 500); h.press = true; h.advance(jc, 1);
    EXPECT(jc.status(CH_WATER1).st == JobState::RUNNING && h.out[CH_WATER1], "running after confirm");
    EXPECT(h.autoOffArmed[CH_WATER1] && h.autoOffMs[CH_WATER1] == 4000, "independent auto-off timer armed for 4000 ms");
    uint64_t on = h.t;
    while (h.out[CH_WATER1] && h.t - on < 10000) h.advance(jc, 1);
    uint64_t dur = h.t - on;
    char m[80]; snprintf(m, sizeof m, "output ON for %llu ms (expect 4000 +/- 1)", (unsigned long long)dur);
    EXPECT(dur >= 3999 && dur <= 4001, m);
    h.advance(jc, 400);
    EXPECT(jc.status(CH_WATER1).st == JobState::COMPLETED, "completed after verification");
    EXPECT(!strcmp(jc.status(CH_WATER1).why, "AUTO_OFF"), "reason AUTO_OFF");
    EXPECT(fabs(jc.estimate(CH_WATER1) - 40.0) < 0.05, "estimated 40 ml at 10 ml/s");
  }
  // ---------- duplicate / expired / unsynced / invalid
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false;
    const char* d;
    EXPECT(jc.start(req("dup", CH_WATER1, Mode::TIME, 1.0, h.epochMs()), &d) == Ack::ACCEPTED, "first accepted");
    h.advance(jc, 1500);
    EXPECT(jc.start(req("dup", CH_WATER1, Mode::TIME, 1.0, h.epochMs()), &d) == Ack::DUPLICATE, "duplicate id rejected after completion");
    EXPECT(jc.start(req("old", CH_WATER1, Mode::TIME, 1.0, h.epochMs() - 9000), &d) == Ack::EXPIRED, "expired command rejected");
    EXPECT(jc.start(req("fut", CH_WATER1, Mode::TIME, 1.0, h.epochMs() + 60000), &d) == Ack::EXPIRED, "future-dated command rejected");
    EXPECT(jc.start(req("neg", CH_WATER1, Mode::TIME, -1, h.epochMs()), &d) == Ack::INVALID, "negative rejected");
    EXPECT(jc.start(req("nan", CH_WATER1, Mode::TIME, NAN, h.epochMs()), &d) == Ack::INVALID, "NaN rejected");
    EXPECT(jc.start(req("lim", CH_WATER1, Mode::TIME, 61, h.epochMs()), &d) == Ack::LIMIT, "above firmware 60 s limit");
    EXPECT(jc.start(req("vol", CH_WATER2, Mode::VOLUME, 2000, h.epochMs()), &d) == Ack::LIMIT, "volume above limit");
    EXPECT(jc.start(req("rot", CH_WATER2, Mode::ROT, 2, h.epochMs()), &d) == Ack::INVALID, "wrong mode for water");
    h.epoch = 0;
    EXPECT(jc.start(req("ns", CH_WATER1, Mode::TIME, 1.0, 1), &d) == Ack::TIME_UNSYNCED, "unsynced clock rejected");
  }
  // ---------- exclusive control, STOP, STOP ALL
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false;
    const char* d;
    EXPECT(jc.start(req("x1", CH_WATER1, Mode::TIME, 10, h.epochMs()), &d) == Ack::ACCEPTED, "water1 started");
    EXPECT(jc.start(req("x2", CH_WATER2, Mode::TIME, 10, h.epochMs()), &d) == Ack::BUSY, "concurrent job rejected (exclusive)");
    EXPECT(jc.start(req("x3", CH_WATER1, Mode::TIME, 10, h.epochMs()), &d) == Ack::BUSY, "same channel busy");
    h.advance(jc, 1200);
    jc.stop(CH_WATER1);
    EXPECT(!h.out[CH_WATER1] && jc.status(CH_WATER1).st == JobState::STOPPED, "stop turns output off");
    EXPECT(jc.elapsedMs(CH_WATER1) >= 1199 && jc.elapsedMs(CH_WATER1) <= 1201, "elapsed recorded at stop");
    jc.lim.maxConcurrent = 2;
    EXPECT(jc.start(req("y1", CH_WATER1, Mode::TIME, 5, h.epochMs()), &d) == Ack::ACCEPTED, "w1");
    EXPECT(jc.start(req("y2", CH_WATER2, Mode::TIME, 5, h.epochMs()), &d) == Ack::ACCEPTED, "w2 with concurrency 2");
    jc.stopAll();
    EXPECT(!h.out[0] && !h.out[1] && !jc.anyActive(), "stop all");
  }
  // ---------- E-stop latches fault, blocks start, needs clear
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false;
    const char* d;
    jc.start(req("e1", CH_WATER1, Mode::TIME, 10, h.epochMs()), &d);
    h.advance(jc, 100); h.estop = true; h.advance(jc, 1);
    EXPECT(!h.out[CH_WATER1] && jc.faultLatched(), "estop stops output and latches fault");
    EXPECT(jc.start(req("e2", CH_WATER1, Mode::TIME, 1, h.epochMs()), &d) == Ack::FAULT_LATCHED, "start blocked while latched");
    EXPECT(jc.clearFault() == Ack::INTERLOCK, "cannot clear while estop active");
    h.estop = false;
    EXPECT(jc.clearFault() == Ack::DONE && !jc.faultLatched(), "clear after estop released");
    h.estop = true;
    EXPECT(jc.start(req("e3", CH_WATER1, Mode::TIME, 1, h.epochMs()), &d) == Ack::INTERLOCK, "start refused with estop active");
  }
  // ---------- power failure / watchdog reset: no automatic restart
  {
    FakeHal h; JobController jc(h); jc.begin(true, "BROWNOUT");
    const char* d;
    EXPECT(jc.faultLatched() && !strcmp(jc.faultCode(), "ABNORMAL_RESET"), "abnormal reset latches fault");
    EXPECT(!h.out[0] && !h.out[1] && !h.out[2], "all outputs off at boot");
    EXPECT(jc.start(req("p1", CH_WATER1, Mode::TIME, 1, h.epochMs()), &d) == Ack::FAULT_LATCHED, "no operation until inspected");
  }
  // ---------- confirmation timeout
  {
    FakeHal h; JobController jc(h); jc.begin(false, "");
    const char* d;
    h.press = true;  // stale press before request must be ignored
    jc.start(req("c1", CH_WATER2, Mode::TIME, 2, h.epochMs()), &d);
    h.advance(jc, 15001);
    EXPECT(jc.status(CH_WATER2).st == JobState::REJECTED && !strcmp(jc.status(CH_WATER2).why, "CONFIRM_TIMEOUT"), "confirm timeout rejects");
    EXPECT(!h.out[CH_WATER2], "never energised");
  }
  // ---------- powder stepper: 10 rotations at 60 rpm, 3200 pulses/rev
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false;
    const char* d;
    EXPECT(jc.start(req("s1", CH_POWDER, Mode::ROT, 10, h.epochMs()), &d) == Ack::ACCEPTED, "powder rot accepted");
    EXPECT(h.stepTotal == 32000 && fabs(h.stepHz - 3200) < 1e-6, "32000 pulses at 3200 Hz");
    h.advance(jc, 10000); h.advance(jc, 400);
    EXPECT(jc.status(CH_POWDER).st == JobState::COMPLETED, "stepper completed");
    EXPECT(fabs(jc.estimate(CH_POWDER) - 12.0) < 1e-6, "12.0 g estimated at 1.2 g/rev");
    EXPECT(jc.start(req("s2", CH_POWDER, Mode::MASS, 10, h.epochMs()), &d) == Ack::ACCEPTED, "mass mode");
    EXPECT(h.stepTotal == 26667, "10 g -> 26667 pulses");
    jc.stop(CH_POWDER);
    EXPECT(!h.stepRun, "stepper stopped");
    EXPECT(jc.start(req("s3", CH_POWDER, Mode::ROT, 150, h.epochMs()), &d) == Ack::LIMIT, "rotation limit");
    EXPECT(jc.start(req("s4", CH_POWDER, Mode::ROT, 0.0001, h.epochMs()), &d) == Ack::LIMIT, "below pulse resolution");
  }
  // ---------- DC powder relay: time-based, reverse refused
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false; jc.powder = PowderDriver::DC_RELAY;
    const char* d;
    StartRequest r = req("d1", CH_POWDER, Mode::ROT, 5, h.epochMs()); r.reverse = true;
    EXPECT(jc.start(r, &d) == Ack::NOT_FITTED, "reverse needs stepper");
    EXPECT(jc.start(req("d2", CH_POWDER, Mode::ROT, 5, h.epochMs()), &d) == Ack::ACCEPTED, "dc rot accepted");
    EXPECT(jc.status(CH_POWDER).durationMs == 5000 && h.autoOffMs[CH_POWDER] == 5000, "5 rev at 60 rpm = 5 s");
    jc.powder = PowderDriver::NONE; jc.stopAll();
    EXPECT(jc.start(req("d3", CH_POWDER, Mode::ROT, 5, h.epochMs()), &d) == Ack::NOT_FITTED, "no driver fitted");
  }
  // ---------- stuck output detection and loop-stall independence
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false;
    const char* d;
    jc.start(req("k1", CH_WATER1, Mode::TIME, 1, h.epochMs()), &d);
    h.stuck = true;
    h.advance(jc, 1400);
    EXPECT(jc.faultLatched() && !strcmp(jc.faultCode(), "OUTPUT_STUCK"), "stuck output detected in VERIFYING");
  }
  // ---------- measured feedback stop (load cell)
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); jc.requireLocalConfirm = false;
    h.scale = true; jc.cal.sf = 420.0;
    const char* d;
    jc.start(req("m1", CH_WATER1, Mode::VOLUME, 50, h.epochMs()), &d);
    h.advance(jc, 1000); h.grams = 50.2; h.advance(jc, 1);
    EXPECT(jc.status(CH_WATER1).st == JobState::VERIFYING && !strcmp(jc.status(CH_WATER1).why, "MEAS_TARGET"), "stopped at measured target");
  }
  // ---------- temperature interlock
  {
    FakeHal h; JobController jc(h); jc.begin(false, ""); h.temp = 75;
    const char* d;
    EXPECT(jc.start(req("t1", CH_WATER1, Mode::TIME, 1, h.epochMs()), &d) == Ack::INTERLOCK, "hot water interlock");
  }
  printf("%d passed, %d failed\n", passes, failures);
  return failures ? 1 : 0;
}
