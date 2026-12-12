import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODULES, activeModules } from '../src/index';

const fw = resolve(__dirname, '../../firmware/esp32');

describe('module registry', () => {
  it('has unique ids', () => {
    expect(new Set(MODULES.map((m) => m.id)).size).toBe(MODULES.length);
  });
  it('points every active/optional module at a firmware file that exists', () => {
    for (const m of activeModules()) expect(existsSync(resolve(fw, m.firmwareDriver)), `${m.id} -> ${m.firmwareDriver}`).toBe(true);
  });
  it('declares a validation requirement for every module', () => {
    for (const m of MODULES) expect(m.validation.length).toBeGreaterThan(10);
  });
  it('keeps planned modules out of the active set', () => {
    expect(activeModules().some((m) => m.status === 'planned')).toBe(false);
  });
});
