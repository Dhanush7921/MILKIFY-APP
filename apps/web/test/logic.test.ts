import { describe, expect, it } from 'vitest';
import { freshness } from '../src/lib/store';
import { fmt, fmtMs, parseNum, ago } from '../src/lib/format';

describe('telemetry freshness labelling', () => {
  it('marks never-received data as unavailable, not zero', () => { expect(freshness(0, 1000)).toBe('none'); });
  it('is live within the stale window', () => { expect(freshness(10_000, 20_000)).toBe('live'); });
  it('becomes stale after 15 s and offline after 35 s by default', () => {
    expect(freshness(0 + 1, 15_002)).toBe('stale');
    expect(freshness(1, 35_002)).toBe('offline');
  });
  it('honours custom windows', () => { expect(freshness(1000, 5000, 2000, 3000)).toBe('offline'); });
});

describe('formatting', () => {
  it('shows a dash for missing values instead of fabricating numbers', () => {
    expect(fmt(null)).toBe('—'); expect(fmt(undefined)).toBe('—'); expect(fmt(NaN)).toBe('—'); expect(fmtMs(null)).toBe('—');
  });
  it('formats numbers and durations', () => { expect(fmt(40, 1)).toBe('40.0'); expect(fmtMs(4000)).toBe('4.0 s'); });
  it('treats empty input as invalid', () => { expect(Number.isNaN(parseNum(''))).toBe(true); expect(parseNum('4.5')).toBe(4.5); });
  it('describes age', () => { expect(ago(0, 1)).toBe('never'); expect(ago(1000, 61_000)).toBe('1m ago'); });
});
