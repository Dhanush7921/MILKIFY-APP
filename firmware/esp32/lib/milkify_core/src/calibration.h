// MILKIFY calibration engine - C++ mirror of calibration/src/index.ts.
// Verified against calibration/test-vectors.json by tests/firmware-host.
// Engineering estimates only. NOT FOR INFANT USE.
#pragma once
#include <stdint.h>

namespace mk {

enum class CalErr : uint8_t { OK = 0, NOT_FINITE, NOT_POSITIVE, NEGATIVE, OUT_OF_RANGE, ZERO_DIVISOR, UNSAFE_DURATION, BAD_UNIT, INSUFFICIENT_DATA, NOT_INTEGER };
const char* calErrName(CalErr e);

struct CalResult {
  bool ok;
  double value;
  CalErr err;
  static CalResult good(double v) { return {true, v, CalErr::OK}; }
  static CalResult bad(CalErr e) { return {false, 0.0, e}; }
};

namespace limits {
constexpr double maxWaterSeconds = 120, maxWaterMl = 1000, maxFlowMlPerSec = 100;
constexpr double maxPowderGrams = 200, maxRotations = 200, maxGramsPerRev = 50, maxRpm = 300, maxPowderSeconds = 300;
constexpr double maxFullSteps = 400, maxMicrostep = 256, maxGearRatio = 100, maxStepRateHz = 20000, maxTempOffsetC = 10;
}  // namespace limits

CalResult waterVolumeFromTime(double seconds, double flow);
CalResult waterTimeFromVolume(double volumeMl, double flow);
CalResult powderMassFromRotations(double rotations, double gpr);
CalResult powderRotationsFromMass(double grams, double gpr);
CalResult motorTimeFromRotations(double rotations, double rpm);
CalResult motorRotationsFromTime(double seconds, double rpm);
CalResult flowFromTrial(double measuredMl, double seconds);
CalResult gramsPerRevFromTrial(double measuredG, double rotations);
CalResult rpmFromTrial(double revolutions, double seconds);
CalResult correctTemperature(double rawC, double offsetC);
CalResult loadCellFactor(double rawWithMass, double rawTare, double knownMassG);
CalResult loadCellMass(double raw, double rawTare, double countsPerGram);

struct StepperPlan {
  bool ok;
  CalErr err;
  double pulsesPerRev;
  uint32_t pulses;
  double actualRotations;
  double resolutionRotations;
  double stepRateHz;
  double durationS;
};
StepperPlan stepperPlan(double rotations, double rpm, double fullStepsPerRev, double microstep, double gearRatio);

}  // namespace mk
