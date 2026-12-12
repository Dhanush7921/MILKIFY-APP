#include "calibration.h"
#include <math.h>

namespace mk {

const char* calErrName(CalErr e) {
  switch (e) {
    case CalErr::OK: return "OK";
    case CalErr::NOT_FINITE: return "NOT_FINITE";
    case CalErr::NOT_POSITIVE: return "NOT_POSITIVE";
    case CalErr::NEGATIVE: return "NEGATIVE";
    case CalErr::OUT_OF_RANGE: return "OUT_OF_RANGE";
    case CalErr::ZERO_DIVISOR: return "ZERO_DIVISOR";
    case CalErr::UNSAFE_DURATION: return "UNSAFE_DURATION";
    case CalErr::BAD_UNIT: return "BAD_UNIT";
    case CalErr::INSUFFICIENT_DATA: return "INSUFFICIENT_DATA";
    case CalErr::NOT_INTEGER: return "NOT_INTEGER";
  }
  return "?";
}

static CalErr checkPositive(double v, double max) {
  if (!isfinite(v)) return CalErr::NOT_FINITE;
  if (v < 0) return CalErr::NEGATIVE;
  if (v == 0) return CalErr::NOT_POSITIVE;
  if (v > max) return CalErr::OUT_OF_RANGE;
  return CalErr::OK;
}
static CalErr checkDivisor(double v, double max) {
  if (!isfinite(v)) return CalErr::NOT_FINITE;
  if (v == 0) return CalErr::ZERO_DIVISOR;
  if (v < 0) return CalErr::NEGATIVE;
  if (v > max) return CalErr::OUT_OF_RANGE;
  return CalErr::OK;
}
static CalErr checkInt(double v, double min, double max) {
  if (!isfinite(v)) return CalErr::NOT_FINITE;
  if (floor(v) != v) return CalErr::NOT_INTEGER;
  if (v < min || v > max) return CalErr::OUT_OF_RANGE;
  return CalErr::OK;
}
#define CHECK(expr) do { CalErr _e = (expr); if (_e != CalErr::OK) return CalResult::bad(_e); } while (0)

CalResult waterVolumeFromTime(double s, double flow) {
  CHECK(checkPositive(s, limits::maxWaterSeconds));
  CHECK(checkDivisor(flow, limits::maxFlowMlPerSec));
  return CalResult::good(s * flow);
}
CalResult waterTimeFromVolume(double v, double flow) {
  CHECK(checkPositive(v, limits::maxWaterMl));
  CHECK(checkDivisor(flow, limits::maxFlowMlPerSec));
  double t = v / flow;
  if (t > limits::maxWaterSeconds) return CalResult::bad(CalErr::UNSAFE_DURATION);
  return CalResult::good(t);
}
CalResult powderMassFromRotations(double r, double gpr) {
  CHECK(checkPositive(r, limits::maxRotations));
  CHECK(checkDivisor(gpr, limits::maxGramsPerRev));
  return CalResult::good(r * gpr);
}
CalResult powderRotationsFromMass(double g, double gpr) {
  CHECK(checkPositive(g, limits::maxPowderGrams));
  CHECK(checkDivisor(gpr, limits::maxGramsPerRev));
  double r = g / gpr;
  if (r > limits::maxRotations) return CalResult::bad(CalErr::OUT_OF_RANGE);
  return CalResult::good(r);
}
CalResult motorTimeFromRotations(double r, double rpm) {
  CHECK(checkPositive(r, limits::maxRotations));
  CHECK(checkDivisor(rpm, limits::maxRpm));
  double t = r * 60.0 / rpm;
  if (t > limits::maxPowderSeconds) return CalResult::bad(CalErr::UNSAFE_DURATION);
  return CalResult::good(t);
}
CalResult motorRotationsFromTime(double s, double rpm) {
  CHECK(checkPositive(s, limits::maxPowderSeconds));
  CHECK(checkDivisor(rpm, limits::maxRpm));
  return CalResult::good(s * rpm / 60.0);
}
CalResult flowFromTrial(double ml, double s) {
  CHECK(checkPositive(ml, limits::maxWaterMl));
  CHECK(checkDivisor(s, limits::maxWaterSeconds));
  return CalResult::good(ml / s);
}
CalResult gramsPerRevFromTrial(double g, double r) {
  CHECK(checkPositive(g, limits::maxPowderGrams));
  CHECK(checkDivisor(r, limits::maxRotations));
  return CalResult::good(g / r);
}
CalResult rpmFromTrial(double revs, double s) {
  CHECK(checkPositive(revs, limits::maxRotations * 10));
  CHECK(checkDivisor(s, limits::maxPowderSeconds));
  return CalResult::good(revs * 60.0 / s);
}
CalResult correctTemperature(double raw, double off) {
  if (!isfinite(raw) || !isfinite(off)) return CalResult::bad(CalErr::NOT_FINITE);
  if (fabs(off) > limits::maxTempOffsetC) return CalResult::bad(CalErr::OUT_OF_RANGE);
  return CalResult::good(raw + off);
}
CalResult loadCellFactor(double rawWith, double rawTare, double known) {
  if (!isfinite(rawWith) || !isfinite(rawTare)) return CalResult::bad(CalErr::NOT_FINITE);
  CHECK(checkPositive(known, 50000));
  double f = (rawWith - rawTare) / known;
  if (f == 0) return CalResult::bad(CalErr::ZERO_DIVISOR);
  return CalResult::good(f);
}
CalResult loadCellMass(double raw, double rawTare, double cpg) {
  if (!isfinite(raw) || !isfinite(rawTare) || !isfinite(cpg)) return CalResult::bad(CalErr::NOT_FINITE);
  if (cpg == 0) return CalResult::bad(CalErr::ZERO_DIVISOR);
  return CalResult::good((raw - rawTare) / cpg);
}

StepperPlan stepperPlan(double rotations, double rpm, double fsr, double micro, double gear) {
  StepperPlan p{};
  p.ok = false;
  CalErr e;
  if ((e = checkPositive(rotations, limits::maxRotations)) != CalErr::OK) { p.err = e; return p; }
  if ((e = checkDivisor(rpm, limits::maxRpm)) != CalErr::OK) { p.err = e; return p; }
  if ((e = checkInt(fsr, 1, limits::maxFullSteps)) != CalErr::OK) { p.err = e; return p; }
  if ((e = checkInt(micro, 1, limits::maxMicrostep)) != CalErr::OK) { p.err = e; return p; }
  if ((e = checkDivisor(gear, limits::maxGearRatio)) != CalErr::OK) { p.err = e; return p; }
  double ppr = fsr * micro * gear;
  double exact = rotations * ppr;
  if (exact > 4294967295.0) { p.err = CalErr::OUT_OF_RANGE; return p; }
  double pulses = round(exact);  // round half away from zero, same as JS Math.round for positives
  if (pulses < 1) { p.err = CalErr::OUT_OF_RANGE; return p; }
  double hz = rpm * ppr / 60.0;
  if (hz > limits::maxStepRateHz) { p.err = CalErr::OUT_OF_RANGE; return p; }
  double dur = pulses / hz;
  if (dur > limits::maxPowderSeconds) { p.err = CalErr::UNSAFE_DURATION; return p; }
  p.ok = true;
  p.err = CalErr::OK;
  p.pulsesPerRev = ppr;
  p.pulses = (uint32_t)pulses;
  p.actualRotations = pulses / ppr;
  p.resolutionRotations = 1.0 / ppr;
  p.stepRateHz = hz;
  p.durationS = dur;
  return p;
}

}  // namespace mk
