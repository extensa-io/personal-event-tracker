import { describe, it, expect, afterEach, vi } from 'vitest';
import { getCurrentPeriod } from '@/lib/fiscal-year';

describe('fiscal period', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves August 2026 to FY27 Q3', () => {
    vi.setSystemTime(new Date('2026-08-17T12:00:00Z'));
    expect(getCurrentPeriod()).toEqual({ fiscalYear: 'FY27', quarter: 'Q3' });
  });

  it('uses America/Toronto, not UTC, at a quarter boundary', () => {
    // 2026-08-01T02:00Z is still Jul 31 22:00 in Toronto, so FY27 Q2.
    vi.setSystemTime(new Date('2026-08-01T02:00:00Z'));
    expect(getCurrentPeriod()).toEqual({ fiscalYear: 'FY27', quarter: 'Q2' });
  });

  it('uses America/Toronto at a fiscal year boundary', () => {
    // 2026-02-01T03:00Z is still Jan 31 22:00 in Toronto, so FY26 Q4.
    vi.setSystemTime(new Date('2026-02-01T03:00:00Z'));
    expect(getCurrentPeriod()).toEqual({ fiscalYear: 'FY26', quarter: 'Q4' });
  });
});
