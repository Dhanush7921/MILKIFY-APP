/**
 * MILKIFY calibration engine (shared by web app, Android app and backend).
 * The firmware implementation in firmware/esp32/lib/calibration mirrors these
 * functions and is verified against the same test-vectors.json.
 *
 * All values are ENGINEERING ESTIMATES derived from calibration constants.
 * They are not verified dispensing measurements. NOT FOR INFANT USE.
 */

export const LIMITS = {
  /** Hard ceilings: firmware enforces its own (equal or lower) limits. */
  maxWaterSeconds: 120,
  maxWaterMl: 1000,
  maxFlowMlPerSec: 100,
  maxPowderGrams: 200,
  maxRotations: 200,
  maxGramsPerRev: 50,
  maxRpm: 300,
  maxPowderSeconds: 300,
  maxFullSteps: 400,
  maxMicrostep: 256,
  maxGearRatio: 100,
  maxStepRateHz: 20000,
  maxTempOffsetC: 10,
  maxTrials: 100,
} as const;

export type CalErrorCode =
  | 'NOT_FINITE'
  | 'NOT_POSITIVE'
  | 'NEGATIVE'
  | 'OUT_OF_RANGE'
  | 'ZERO_DIVISOR'
  | 'UNSAFE_DURATION'
  | 'BAD_UNIT'
  | 'INSUFFICIENT_DATA'
  | 'NOT_INTEGER';

export class CalibrationError extends Error {
  constructor(public readonly code: CalErrorCode, message: string) {
    super(message);
    this.name = 'CalibrationError';
  }
}

export type Result<T> = { ok: true; value: T } | { ok: false; code: CalErrorCode; message: string };

export function attempt<T>(fn: () => T): Result<T> {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof CalibrationError) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
}

function fail(code: CalErrorCode, msg: string): never {
  throw new CalibrationError(code, msg);
}

/** Validates a strictly positive finite number within [min, max]. */
export function requirePositive(name: string, v: number, max: number = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('NOT_FINITE', `${name} must be a finite number`);
  if (v < 0) fail('NEGATIVE', `${name} must not be negative`);
  if (v === 0) fail('NOT_POSITIVE', `${name} must be greater than zero`);
  if (v > max) fail('OUT_OF_RANGE', `${name} exceeds maximum ${max}`);
  return v;
}

function requireDivisor(name: string, v: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('NOT_FINITE', `${name} must be a finite number`);
  if (v === 0) fail('ZERO_DIVISOR', `${name} must not be zero`);
  if (v < 0) fail('NEGATIVE', `${name} must not be negative`);
  if (v > max) fail('OUT_OF_RANGE', `${name} exceeds maximum ${max}`);
  return v;
}

function requireInt(name: string, v: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('NOT_FINITE', `${name} must be a finite number`);
  if (!Number.isInteger(v)) fail('NOT_INTEGER', `${name} must be an integer`);
  if (v < min || v > max) fail('OUT_OF_RANGE', `${name} must be between ${min} and ${max}`);
  return v;
}

/** Round half away from zero to `dp` decimals (stable for display and vectors). */
export function roundTo(v: number, dp: number): number {
  const f = 10 ** dp;
  return (Math.sign(v) * Math.round(Number((Math.abs(v) * f).toPrecision(15)))) / f;
}

// ---------------------------------------------------------------- water ----

/** Volume (ml) = Time (s) x Flow (ml/s). */
export function waterVolumeFromTime(seconds: number, flowMlPerSec: number): number {
  requirePositive('time', seconds, LIMITS.maxWaterSeconds);
  requireDivisor('flow rate', flowMlPerSec, LIMITS.maxFlowMlPerSec);
  return seconds * flowMlPerSec;
}

/** Time (s) = Volume (ml) / Flow (ml/s). Rejects results above the safe duration. */
export function waterTimeFromVolume(volumeMl: number, flowMlPerSec: number): number {
  requirePositive('volume', volumeMl, LIMITS.maxWaterMl);
  requireDivisor('flow rate', flowMlPerSec, LIMITS.maxFlowMlPerSec);
  const t = volumeMl / flowMlPerSec;
  if (t > LIMITS.maxWaterSeconds) fail('UNSAFE_DURATION', `computed duration ${roundTo(t, 2)} s exceeds ${LIMITS.maxWaterSeconds} s`);
  return t;
}

// --------------------------------------------------------------- powder ----

/** Powder mass (g) = Rotations x Grams per rotation. */
export function powderMassFromRotations(rotations: number, gramsPerRev: number): number {
  requirePositive('rotations', rotations, LIMITS.maxRotations);
  requireDivisor('grams per rotation', gramsPerRev, LIMITS.maxGramsPerRev);
  return rotations * gramsPerRev;
}

/** Rotations = Required grams / Grams per rotation. */
export function powderRotationsFromMass(grams: number, gramsPerRev: number): number {
  requirePositive('mass', grams, LIMITS.maxPowderGrams);
  requireDivisor('grams per rotation', gramsPerRev, LIMITS.maxGramsPerRev);
  const r = grams / gramsPerRev;
  if (r > LIMITS.maxRotations) fail('OUT_OF_RANGE', `computed rotations ${roundTo(r, 3)} exceed ${LIMITS.maxRotations}`);
  return r;
}

/** Time (s) = Rotations x 60 / RPM. */
export function motorTimeFromRotations(rotations: number, rpm: number): number {
  requirePositive('rotations', rotations, LIMITS.maxRotations);
  requireDivisor('rpm', rpm, LIMITS.maxRpm);
  const t = (rotations * 60) / rpm;
  if (t > LIMITS.maxPowderSeconds) fail('UNSAFE_DURATION', `computed duration ${roundTo(t, 2)} s exceeds ${LIMITS.maxPowderSeconds} s`);
  return t;
}

/** Rotations = Time (s) x RPM / 60 (estimate; DC motors without feedback). */
export function motorRotationsFromTime(seconds: number, rpm: number): number {
  requirePositive('time', seconds, LIMITS.maxPowderSeconds);
  requireDivisor('rpm', rpm, LIMITS.maxRpm);
  return (seconds * rpm) / 60;
}

export interface StepperConfig {
  fullStepsPerRev: number; // e.g. 200 for a 1.8 deg motor
  microstep: number; // driver microstepping factor (1,2,4,8,16,32,...)
  gearRatio: number; // motor revolutions per auger revolution (1 = direct drive)
}

export interface StepperPlan {
  pulsesPerRev: number;
  pulses: number; // integer pulses commanded
  actualRotations: number; // rotations achievable with integer pulses
  resolutionRotations: number; // one pulse expressed in auger rotations
  roundingErrorRotations: number; // actual - requested
  stepRateHz: number;
  durationS: number;
}

/**
 * Stepper pulses = Rotations x Full steps x Microstepping x Gear ratio, rounded
 * to the nearest whole pulse. Reports the achievable resolution and error.
 */
export function stepperPlan(rotations: number, rpm: number, cfg: StepperConfig): StepperPlan {
  requirePositive('rotations', rotations, LIMITS.maxRotations);
  requireDivisor('rpm', rpm, LIMITS.maxRpm);
  requireInt('full steps per revolution', cfg.fullStepsPerRev, 1, LIMITS.maxFullSteps);
  requireInt('microstepping', cfg.microstep, 1, LIMITS.maxMicrostep);
  requireDivisor('gear ratio', cfg.gearRatio, LIMITS.maxGearRatio);
  const pulsesPerRev = cfg.fullStepsPerRev * cfg.microstep * cfg.gearRatio;
  const exact = rotations * pulsesPerRev;
  if (exact > 0xffffffff) fail('OUT_OF_RANGE', 'pulse count overflows 32-bit counter');
  const pulses = Math.round(exact);
  if (pulses < 1) fail('OUT_OF_RANGE', 'requested rotation is below one pulse of resolution');
  const actualRotations = pulses / pulsesPerRev;
  const stepRateHz = (rpm * pulsesPerRev) / 60;
  if (stepRateHz > LIMITS.maxStepRateHz) fail('OUT_OF_RANGE', `step rate ${roundTo(stepRateHz, 1)} Hz exceeds ${LIMITS.maxStepRateHz} Hz`);
  const durationS = pulses / stepRateHz;
  if (durationS > LIMITS.maxPowderSeconds) fail('UNSAFE_DURATION', `computed duration ${roundTo(durationS, 2)} s exceeds ${LIMITS.maxPowderSeconds} s`);
  return {
    pulsesPerRev,
    pulses,
    actualRotations,
    resolutionRotations: 1 / pulsesPerRev,
    roundingErrorRotations: actualRotations - rotations,
    stepRateHz,
    durationS,
  };
}

// ---------------------------------------------------------- calibration ----

/** Flow (ml/s) from a measured trial: collected volume / elapsed time. */
export function flowFromTrial(measuredMl: number, seconds: number): number {
  requirePositive('measured volume', measuredMl, LIMITS.maxWaterMl);
  requireDivisor('elapsed time', seconds, LIMITS.maxWaterSeconds);
  return measuredMl / seconds;
}

/** Grams per rotation from a measured trial: collected mass / rotations. */
export function gramsPerRevFromTrial(measuredG: number, rotations: number): number {
  requirePositive('measured mass', measuredG, LIMITS.maxPowderGrams);
  requireDivisor('rotations', rotations, LIMITS.maxRotations);
  return measuredG / rotations;
}

/** RPM = revolutions x 60 / seconds. */
export function rpmFromTrial(revolutions: number, seconds: number): number {
  requirePositive('revolutions', revolutions, LIMITS.maxRotations * 10);
  requireDivisor('elapsed time', seconds, LIMITS.maxPowderSeconds);
  return (revolutions * 60) / seconds;
}

/** Corrected temperature = raw + offset (offset from a reference thermometer). */
export function correctTemperature(rawC: number, offsetC: number): number {
  if (!Number.isFinite(rawC)) fail('NOT_FINITE', 'temperature must be finite');
  if (!Number.isFinite(offsetC)) fail('NOT_FINITE', 'offset must be finite');
  if (Math.abs(offsetC) > LIMITS.maxTempOffsetC) fail('OUT_OF_RANGE', `offset magnitude exceeds ${LIMITS.maxTempOffsetC} C`);
  return rawC + offsetC;
}

/** Temperature offset = reference - raw sensor reading. */
export function temperatureOffset(referenceC: number, rawC: number): number {
  if (!Number.isFinite(referenceC) || !Number.isFinite(rawC)) fail('NOT_FINITE', 'temperatures must be finite');
  const off = referenceC - rawC;
  if (Math.abs(off) > LIMITS.maxTempOffsetC) fail('OUT_OF_RANGE', `offset magnitude exceeds ${LIMITS.maxTempOffsetC} C`);
  return off;
}

/** Load-cell scale factor (counts per gram) from tare and a known reference mass. */
export function loadCellFactor(rawWithMass: number, rawTare: number, knownMassG: number): number {
  if (!Number.isFinite(rawWithMass) || !Number.isFinite(rawTare)) fail('NOT_FINITE', 'raw readings must be finite');
  requirePositive('reference mass', knownMassG, 50000);
  const f = (rawWithMass - rawTare) / knownMassG;
  if (f === 0) fail('ZERO_DIVISOR', 'reference mass produced no change in reading');
  return f;
}

/** Mass (g) from a raw load-cell reading. */
export function loadCellMass(raw: number, rawTare: number, countsPerGram: number): number {
  if (!Number.isFinite(raw) || !Number.isFinite(rawTare)) fail('NOT_FINITE', 'raw readings must be finite');
  if (!Number.isFinite(countsPerGram)) fail('NOT_FINITE', 'scale factor must be finite');
  if (countsPerGram === 0) fail('ZERO_DIVISOR', 'scale factor must not be zero');
  return (raw - rawTare) / countsPerGram;
}

export interface TrialStats {
  n: number;
  mean: number;
  stdDev: number; // sample standard deviation (n-1)
  cvPercent: number; // coefficient of variation
  min: number;
  max: number;
  range: number;
  /** Present when a nominal/expected value is given. */
  meanErrorPercent?: number;
  maxAbsErrorPercent?: number;
}

/** Statistics over repeated calibration trials (at least 2 values). */
export function trialStats(values: readonly number[], nominal?: number): TrialStats {
  if (!Array.isArray(values) || values.length < 2) fail('INSUFFICIENT_DATA', 'at least two trial values are required');
  if (values.length > LIMITS.maxTrials) fail('OUT_OF_RANGE', `no more than ${LIMITS.maxTrials} trials`);
  for (const v of values) if (!Number.isFinite(v)) fail('NOT_FINITE', 'trial values must be finite');
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1);
  const stdDev = Math.sqrt(variance);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const out: TrialStats = { n, mean, stdDev, cvPercent: mean === 0 ? NaN : (stdDev / Math.abs(mean)) * 100, min, max, range: max - min };
  if (nominal !== undefined) {
    requireDivisor('nominal value', Math.abs(nominal), Number.MAX_SAFE_INTEGER);
    out.meanErrorPercent = ((mean - nominal) / nominal) * 100;
    out.maxAbsErrorPercent = Math.max(...values.map((v) => Math.abs((v - nominal) / nominal) * 100));
  }
  return out;
}

// ----------------------------------------------------------------- units ----

export type VolumeUnit = 'ml' | 'l';
export type MassUnit = 'g' | 'kg' | 'mg';
export type TimeUnit = 's' | 'ms' | 'min';

export function toMl(v: number, unit: string): number {
  if (!Number.isFinite(v)) fail('NOT_FINITE', 'value must be finite');
  if (unit === 'ml') return v;
  if (unit === 'l') return v * 1000;
  return fail('BAD_UNIT', `unsupported volume unit "${unit}"`);
}

export function toGrams(v: number, unit: string): number {
  if (!Number.isFinite(v)) fail('NOT_FINITE', 'value must be finite');
  if (unit === 'g') return v;
  if (unit === 'kg') return v * 1000;
  if (unit === 'mg') return v / 1000;
  return fail('BAD_UNIT', `unsupported mass unit "${unit}"`);
}

export function toSeconds(v: number, unit: string): number {
  if (!Number.isFinite(v)) fail('NOT_FINITE', 'value must be finite');
  if (unit === 's') return v;
  if (unit === 'ms') return v / 1000;
  if (unit === 'min') return v * 60;
  return fail('BAD_UNIT', `unsupported time unit "${unit}"`);
}

/** Initial editable examples from the development plan; NOT verified hardware values. */
export const EXAMPLE_CALIBRATION = {
  water1FlowMlPerSec: 10,
  water2FlowMlPerSec: 10,
  powderGramsPerRev: 1.2,
  powderRpm: 60,
  stepper: { fullStepsPerRev: 200, microstep: 16, gearRatio: 1 } satisfies StepperConfig,
  tempOffsetC: 0,
} as const;
