#include "job_controller.h"
#include <math.h>
#include <stdio.h>

namespace mk {

static const char* kCh[] = {"water1", "water2", "powder"};
static const char* kSt[] = {"IDLE", "VALIDATING", "AWAIT_CONFIRM", "RUNNING", "VERIFYING", "COMPLETED", "STOPPED", "REJECTED", "TIMEOUT", "FAULT"};
static const char* kMode[] = {"none", "time", "volume", "rot", "mass"};
static const char* kAck[] = {"ACCEPTED", "DONE", "DUPLICATE", "EXPIRED", "INVALID", "BUSY", "INTERLOCK", "UNAUTHORIZED", "LIMIT", "NOT_FITTED", "FAULT_LATCHED", "TIME_UNSYNCED", "UNKNOWN_OP"};

const char* channelName(Channel c) { return c < CH_COUNT ? kCh[c] : "?"; }
const char* stateName(JobState s) { return kSt[(int)s]; }
const char* modeName(Mode m) { return kMode[(int)m]; }
const char* ackName(Ack a) { return kAck[(int)a]; }
bool parseChannel(const char* s, Channel& out) {
  for (int i = 0; i < CH_COUNT; i++) if (s && strcmp(s, kCh[i]) == 0) { out = (Channel)i; return true; }
  return false;
}
bool parseMode(const char* s, Mode& out) {
  for (int i = 1; i < 5; i++) if (s && strcmp(s, kMode[i]) == 0) { out = (Mode)i; return true; }
  return false;
}

static void copyId(char* dst, const char* src) { strncpy(dst, src ? src : "", 32); dst[32] = 0; }

bool JobController::seen(const char* id) const {
  if (!id || !*id) return false;
  for (int i = 0; i < kSeen; i++) if (seen_[i][0] && strcmp(seen_[i], id) == 0) return true;
  return false;
}
void JobController::remember(const char* id) {
  if (!id || !*id) return;
  copyId(seen_[seenPos_], id);
  seenPos_ = (seenPos_ + 1) % kSeen;
}

void JobController::begin(bool abnormalReset, const char* resetReason) {
  for (int i = 0; i < CH_COUNT; i++) { ch_[i] = ChannelStatus(); outputsOff((Channel)i); }
  // No automatic restart after power loss / crash: an abnormal reset latches a fault.
  if (abnormalReset) {
    char m[64];
    snprintf(m, sizeof m, "Abnormal reset (%s): inspect before clearing", resetReason ? resetReason : "?");
    latchFault("ABNORMAL_RESET", m);
  }
}

void JobController::latchFault(const char* code, const char* msg) {
  for (int i = 0; i < CH_COUNT; i++) {
    if (isActive(ch_[i].st)) finishRun((Channel)i, JobState::FAULT, code);
    else outputsOff((Channel)i);
  }
  if (!fault_) {
    fault_ = true;
    strncpy(faultCode_, code, sizeof faultCode_ - 1);
    strncpy(faultMsg_, msg, sizeof faultMsg_ - 1);
  }
}

Ack JobController::clearFault() {
  if (anyActive()) return Ack::BUSY;
  if (hal_.estopActive()) return Ack::INTERLOCK;
  fault_ = false;
  faultCode_[0] = faultMsg_[0] = 0;
  for (int i = 0; i < CH_COUNT; i++) if (ch_[i].st == JobState::FAULT) { ch_[i].st = JobState::IDLE; ch_[i].dirty = true; }
  return Ack::DONE;
}

bool JobController::anyActive() const {
  for (int i = 0; i < CH_COUNT; i++) if (isActive(ch_[i].st)) return true;
  return false;
}

void JobController::outputsOff(Channel ch) {
  if (ch == CH_POWDER) {
    hal_.stepperStop();
    hal_.setOutput(ch, false, false);
  } else {
    hal_.setOutput(ch, false, false);
  }
  hal_.cancelAutoOff(ch);
  ch_[ch].out = false;
}

Ack JobController::start(const StartRequest& r, const char** detail) {
  static char buf[72];
  *detail = "";
  if (r.ch >= CH_COUNT) { *detail = "unknown channel"; return Ack::INVALID; }
  // 1. replay / duplicate protection (checked before anything else, recorded always)
  if (seen(r.id)) { *detail = "command id already processed"; return Ack::DUPLICATE; }
  remember(r.id);
  // 2. expiry
  int64_t now = hal_.epochMs();
  if (requireTimeSync && now <= 0) { *detail = "device clock not synchronised"; return Ack::TIME_UNSYNCED; }
  if (now > 0 && (now > r.ts + (int64_t)r.ttl || r.ts > now + 5000)) { *detail = "command expired or clock skew"; return Ack::EXPIRED; }
  // 3. latched faults and interlocks
  if (fault_) { *detail = faultCode_; return Ack::FAULT_LATCHED; }
  if (hal_.estopActive()) { *detail = "emergency stop input active"; return Ack::INTERLOCK; }
  // 4. exclusivity
  if (isActive(ch_[r.ch].st)) { *detail = "channel busy"; return Ack::BUSY; }
  int active = 0;
  for (int i = 0; i < CH_COUNT; i++) if (isActive(ch_[i].st)) active++;
  if (active >= lim.maxConcurrent) { *detail = "another operation is active (exclusive control)"; return Ack::BUSY; }

  ChannelStatus s;
  copyId(s.job, r.id);
  s.mode = r.mode;
  s.target = r.value;
  s.reverse = r.reverse;

  if (r.ch == CH_WATER1 || r.ch == CH_WATER2) {
    int w = r.ch;
    if (!waterFitted[w]) { *detail = "water channel not fitted"; return Ack::NOT_FITTED; }
    if (r.reverse) { *detail = "reverse not valid for water"; return Ack::INVALID; }
    if (hal_.tempValid() && hal_.tempC() > lim.tempInterlockC) { *detail = "water temperature above interlock"; return Ack::INTERLOCK; }
    double flow = cal.flow[w];
    double seconds;
    if (r.mode == Mode::TIME) {
      CalResult v = waterVolumeFromTime(r.value, flow);
      if (!v.ok) { snprintf(buf, sizeof buf, "time: %s", calErrName(v.err)); *detail = buf; return v.err == CalErr::OUT_OF_RANGE ? Ack::LIMIT : Ack::INVALID; }
      seconds = r.value;
    } else if (r.mode == Mode::VOLUME) {
      CalResult t = waterTimeFromVolume(r.value, flow);
      if (!t.ok) { snprintf(buf, sizeof buf, "volume: %s", calErrName(t.err)); *detail = buf; return (t.err == CalErr::OUT_OF_RANGE || t.err == CalErr::UNSAFE_DURATION) ? Ack::LIMIT : Ack::INVALID; }
      seconds = t.value;
      // Feedback-based dispensing when a calibrated load cell is fitted (1 g ~ 1 ml water bench approximation).
      s.measuredStop = hal_.scaleValid() && cal.sf != 0;
    } else { *detail = "water mode must be time or volume"; return Ack::INVALID; }
    double ms = seconds * 1000.0;
    if (ms > lim.waterMaxMs) { *detail = "exceeds firmware water run limit"; return Ack::LIMIT; }
    if (ms < 50) { *detail = "below minimum controllable duration (50 ms)"; return Ack::LIMIT; }
    s.durationMs = (uint32_t)lround(ms);
    s.estRate = flow / 1000.0;
    s.estUnit = "ml";
  } else {
    if (powder == PowderDriver::NONE) { *detail = "powder driver not fitted"; return Ack::NOT_FITTED; }
    double rpm = r.rpm > 0 ? r.rpm : cal.rpm;
    if (!isfinite(rpm) || rpm <= 0 || rpm > lim.maxRpm) { *detail = "rpm outside firmware limit"; return Ack::LIMIT; }
    double rotations;
    if (r.mode == Mode::ROT) rotations = r.value;
    else if (r.mode == Mode::MASS) {
      CalResult rr = powderRotationsFromMass(r.value, cal.gpr);
      if (!rr.ok) { snprintf(buf, sizeof buf, "mass: %s", calErrName(rr.err)); *detail = buf; return rr.err == CalErr::OUT_OF_RANGE ? Ack::LIMIT : Ack::INVALID; }
      rotations = rr.value;
      s.measuredStop = hal_.scaleValid() && cal.sf != 0;
    } else if (r.mode == Mode::TIME) {
      CalResult rr = motorRotationsFromTime(r.value, rpm);
      if (!rr.ok) { snprintf(buf, sizeof buf, "time: %s", calErrName(rr.err)); *detail = buf; return rr.err == CalErr::OUT_OF_RANGE ? Ack::LIMIT : Ack::INVALID; }
      rotations = rr.value;
    } else { *detail = "powder mode must be time, rot or mass"; return Ack::INVALID; }
    if (!isfinite(rotations) || rotations <= 0) { *detail = "invalid rotations"; return Ack::INVALID; }
    if (rotations > lim.maxRotations) { *detail = "exceeds firmware rotation limit"; return Ack::LIMIT; }
    if (powder == PowderDriver::STEPPER) {
      StepperPlan p = stepperPlan(rotations, rpm, cal.fsr, cal.micro, cal.gear);
      if (!p.ok) { snprintf(buf, sizeof buf, "stepper: %s", calErrName(p.err)); *detail = buf; return Ack::LIMIT; }
      s.useStepper = true;
      s.pulses = p.pulses;
      s.durationMs = (uint32_t)lround(p.durationS * 1000.0);
    } else {
      // DC motor without position feedback: rotation count is an estimate from calibrated RPM.
      CalResult t = motorTimeFromRotations(rotations, rpm);
      if (!t.ok) { snprintf(buf, sizeof buf, "time: %s", calErrName(t.err)); *detail = buf; return Ack::LIMIT; }
      s.durationMs = (uint32_t)lround(t.value * 1000.0);
      if (r.reverse) { *detail = "reverse requires a stepper / H-bridge driver"; return Ack::NOT_FITTED; }
    }
    if (s.durationMs > lim.powderMaxMs) { *detail = "exceeds firmware powder run limit"; return Ack::LIMIT; }
    if (s.durationMs < 50) { *detail = "below minimum controllable duration (50 ms)"; return Ack::LIMIT; }
    s.estRate = (rotations * cal.gpr) / (double)s.durationMs;
    s.estUnit = "g";
  }

  s.st = JobState::VALIDATING;
  s.dirty = true;
  ch_[r.ch] = s;
  if (requireLocalConfirm) {
    ch_[r.ch].st = JobState::AWAIT_CONFIRM;
    ch_[r.ch].confirmDeadline = hal_.nowMs() + lim.confirmWindowMs;
    hal_.confirmPressedEdge();  // discard any press that happened before the request
  } else {
    beginRun(r.ch);
  }
  return Ack::ACCEPTED;
}

void JobController::beginRun(Channel ch) {
  ChannelStatus& s = ch_[ch];
  s.startMs = hal_.nowMs();
  s.scaleStart = hal_.scaleValid() ? hal_.scaleGrams() : 0;
  if (ch == CH_POWDER && s.useStepper) {
    hal_.stepperStart(s.pulses, (double)s.pulses * 1000.0 / (double)s.durationMs, s.reverse);
  } else {
    hal_.setOutput(ch, true, s.reverse);
    hal_.armAutoOff(ch, s.durationMs);  // independent timer turns the output OFF even if loop stalls
  }
  s.out = true;
  s.st = JobState::RUNNING;
  s.dirty = true;
}

void JobController::finishRun(Channel ch, JobState st, const char* why) {
  outputsOff(ch);
  ChannelStatus& s = ch_[ch];
  if (s.st == JobState::RUNNING) s.endMs = hal_.nowMs();
  s.why = why;
  if (st == JobState::COMPLETED) {
    s.st = JobState::VERIFYING;
    s.verifyUntil = hal_.nowMs() + lim.verifyMs;
  } else {
    s.st = st;
  }
  s.dirty = true;
}

void JobController::stop(Channel ch, const char* why) {
  if (ch >= CH_COUNT) return;
  if (isActive(ch_[ch].st)) {
    // A stop during VERIFYING keeps the completed result, outputs are already off.
    if (ch_[ch].st == JobState::VERIFYING) { outputsOff(ch); return; }
    finishRun(ch, JobState::STOPPED, why);
  } else {
    outputsOff(ch);  // idempotent: always drive OFF
  }
}

void JobController::stopAll(const char* why) {
  for (int i = 0; i < CH_COUNT; i++) stop((Channel)i, why);
}

uint32_t JobController::elapsedMs(Channel ch) const {
  const ChannelStatus& s = ch_[ch];
  if (s.startMs == 0) return 0;
  uint64_t end = (s.st == JobState::RUNNING) ? hal_.nowMs() : (s.endMs ? s.endMs : s.startMs);
  return (uint32_t)(end - s.startMs);
}
uint32_t JobController::remainingMs(Channel ch) const {
  const ChannelStatus& s = ch_[ch];
  if (s.st == JobState::AWAIT_CONFIRM) return s.durationMs;
  if (s.st != JobState::RUNNING) return 0;
  uint32_t el = elapsedMs(ch);
  return el >= s.durationMs ? 0 : s.durationMs - el;
}
double JobController::estimate(Channel ch) const {
  const ChannelStatus& s = ch_[ch];
  if (ch == CH_POWDER && s.useStepper) {
    uint32_t done = s.st == JobState::RUNNING ? hal_.stepperDone() : (s.st == JobState::AWAIT_CONFIRM ? 0 : hal_.stepperDone());
    double ppr = cal.fsr * cal.micro * cal.gear;
    return ppr > 0 ? (double)done / ppr * cal.gpr : 0;
  }
  return s.estRate * (double)elapsedMs(ch);
}
bool JobController::measurement(Channel ch, double& out) const {
  const ChannelStatus& s = ch_[ch];
  if (!hal_.scaleValid() || cal.sf == 0 || s.startMs == 0) return false;
  out = hal_.scaleGrams() - s.scaleStart;
  return true;
}

void JobController::tick() {
  uint64_t now = hal_.nowMs();
  bool estop = hal_.estopActive();
  if (estop && anyActive()) latchFault("ESTOP", "Emergency stop input opened during operation");
  bool press = false;
  bool pressChecked = false;
  for (int i = 0; i < CH_COUNT; i++) {
    Channel ch = (Channel)i;
    ChannelStatus& s = ch_[i];
    switch (s.st) {
      case JobState::AWAIT_CONFIRM:
        if (!pressChecked) { press = hal_.confirmPressedEdge(); pressChecked = true; }
        if (press) { beginRun(ch); press = false; }
        else if (now >= s.confirmDeadline) { s.st = JobState::REJECTED; s.why = "CONFIRM_TIMEOUT"; s.dirty = true; }
        break;
      case JobState::RUNNING: {
        uint32_t el = (uint32_t)(now - s.startMs);
        if (s.useStepper) {
          if (!hal_.stepperRunning() && hal_.stepperDone() >= s.pulses) finishRun(ch, JobState::COMPLETED, "AUTO_OFF");
          else if (el > s.durationMs + s.durationMs / 5 + 1000) { finishRun(ch, JobState::TIMEOUT, "WATCHDOG"); latchFault("STEP_TIMEOUT", "Stepper did not finish within expected time"); }
        } else if (el >= s.durationMs) {
          finishRun(ch, JobState::COMPLETED, "AUTO_OFF");
        }
        if (s.st == JobState::RUNNING && s.measuredStop) {
          double m;
          if (measurement(ch, m) && m >= s.target) finishRun(ch, JobState::COMPLETED, "MEAS_TARGET");
        }
        // Hard runtime ceiling independent of the planned duration.
        uint32_t hardMax = (ch == CH_POWDER ? lim.powderMaxMs : lim.waterMaxMs) + 2000;
        if (s.st == JobState::RUNNING && el > hardMax) { finishRun(ch, JobState::TIMEOUT, "WATCHDOG"); latchFault("RUN_LIMIT", "Runtime ceiling exceeded"); }
        break;
      }
      case JobState::VERIFYING:
        if (now >= s.verifyUntil) {
          bool stuck = hal_.outputReadback(ch) || hal_.outputFeedback(ch) == 1 || (ch == CH_POWDER && hal_.stepperRunning());
          if (stuck) { s.st = JobState::FAULT; s.why = "OUTPUT_STUCK"; s.dirty = true; latchFault("OUTPUT_STUCK", "Output still active after OFF command"); }
          else { s.st = JobState::COMPLETED; s.dirty = true; }
        }
        break;
      default:
        break;
    }
  }
}

}  // namespace mk
