import { describe, expect, it } from 'vitest';
import * as C from '../src/index';
import data from '../test-vectors.json';

type Vec = { fn: string; args: (number | string)[]; expect?: number; tol?: number; error?: string };
const num = (a: number | string) => (typeof a === 'number' ? a : Number(a));

function run(fn: string, a: number[]): number {
  switch (fn) {
    case 'waterVolumeFromTime': return C.waterVolumeFromTime(a[0]!, a[1]!);
    case 'waterTimeFromVolume': return C.waterTimeFromVolume(a[0]!, a[1]!);
    case 'powderMassFromRotations': return C.powderMassFromRotations(a[0]!, a[1]!);
    case 'powderRotationsFromMass': return C.powderRotationsFromMass(a[0]!, a[1]!);
    case 'motorTimeFromRotations': return C.motorTimeFromRotations(a[0]!, a[1]!);
    case 'motorRotationsFromTime': return C.motorRotationsFromTime(a[0]!, a[1]!);
    case 'stepperPulses': return C.stepperPlan(a[0]!, a[1]!, { fullStepsPerRev: a[2]!, microstep: a[3]!, gearRatio: a[4]! }).pulses;
    case 'stepperActualRotations': return C.stepperPlan(a[0]!, a[1]!, { fullStepsPerRev: a[2]!, microstep: a[3]!, gearRatio: a[4]! }).actualRotations;
    case 'flowFromTrial': return C.flowFromTrial(a[0]!, a[1]!);
    case 'gramsPerRevFromTrial': return C.gramsPerRevFromTrial(a[0]!, a[1]!);
    case 'rpmFromTrial': return C.rpmFromTrial(a[0]!, a[1]!);
    case 'correctTemperature': return C.correctTemperature(a[0]!, a[1]!);
    case 'loadCellFactor': return C.loadCellFactor(a[0]!, a[1]!, a[2]!);
    case 'loadCellMass': return C.loadCellMass(a[0]!, a[1]!, a[2]!);
    default: throw new Error(`unknown vector fn ${fn}`);
  }
}

describe('shared calibration vectors', () => {
  for (const [i, v] of (data.vectors as Vec[]).entries()) {
    const args = v.args.map(num);
    it(`#${i} ${v.fn}(${v.args.join(', ')}) -> ${v.error ?? v.expect}`, () => {
      if (v.error) {
        const r = C.attempt(() => run(v.fn, args));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe(v.error);
      } else {
        expect(Math.abs(run(v.fn, args) - v.expect!)).toBeLessThanOrEqual(v.tol ?? 1e-9);
      }
    });
  }
});

describe('stepper plan details', () => {
  it('reports resolution and rounding error for 10 g at 1.2 g/rev', () => {
    const r = C.powderRotationsFromMass(10, 1.2);
    const p = C.stepperPlan(r, 60, C.EXAMPLE_CALIBRATION.stepper);
    expect(p.pulsesPerRev).toBe(3200);
    expect(p.pulses).toBe(26667);
    expect(p.resolutionRotations).toBeCloseTo(1 / 3200, 12);
    expect(Math.abs(p.roundingErrorRotations)).toBeLessThanOrEqual(p.resolutionRotations / 2);
    expect(p.stepRateHz).toBe(3200);
    expect(p.durationS).toBeCloseTo(26667 / 3200, 9);
  });
  it('rejects overflow of 32-bit pulse counter', () => {
    expect(C.attempt(() => C.stepperPlan(200, 1, { fullStepsPerRev: 400, microstep: 256, gearRatio: 100 })).ok).toBe(false);
  });
});

describe('trial statistics', () => {
  it('computes mean, sample deviation and error against nominal', () => {
    const s = C.trialStats([9.8, 10.1, 10.0, 10.3, 9.9], 10);
    expect(s.n).toBe(5);
    expect(s.mean).toBeCloseTo(10.02, 12);
    expect(s.stdDev).toBeCloseTo(Math.sqrt(0.148 / 4), 12);
    expect(s.min).toBe(9.8);
    expect(s.max).toBe(10.3);
    expect(s.range).toBeCloseTo(0.5, 12);
    expect(s.meanErrorPercent).toBeCloseTo(0.2, 10);
    expect(s.maxAbsErrorPercent).toBeCloseTo(3, 10);
  });
  it('requires at least two trials and finite values', () => {
    expect(C.attempt(() => C.trialStats([1])).ok).toBe(false);
    expect(C.attempt(() => C.trialStats([1, NaN])).ok).toBe(false);
    expect(C.attempt(() => C.trialStats([1, 2], 0)).ok).toBe(false);
  });
});

describe('units and helpers', () => {
  it('converts units and rejects unknown units', () => {
    expect(C.toMl(0.25, 'l')).toBe(250);
    expect(C.toGrams(1500, 'mg')).toBe(1.5);
    expect(C.toSeconds(2, 'min')).toBe(120);
    const r = C.attempt(() => C.toMl(1, 'cup'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('BAD_UNIT');
  });
  it('rounds half away from zero', () => {
    expect(C.roundTo(1.005, 2)).toBe(1.01);
    expect(C.roundTo(-2.5, 0)).toBe(-3);
  });
  it('temperature offset from reference', () => {
    expect(C.temperatureOffset(37.0, 36.6)).toBeCloseTo(0.4, 12);
    expect(C.attempt(() => C.temperatureOffset(80, 20)).ok).toBe(false);
  });
});
