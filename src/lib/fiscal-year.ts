export const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;
export type Quarter = (typeof QUARTERS)[number];

/**
 * The fiscal calendar is anchored to head-office local time, so the current
 * FY/quarter is identical whether it is computed on the server (UTC) or in a
 * browser in any timezone.
 */
export const FISCAL_TIME_ZONE = 'America/Toronto';

const zonedFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: FISCAL_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
});

/** Calendar year and 0-indexed month for `date` in America/Toronto. */
function zonedYearMonth(date: Date): { year: number; month: number } {
  const parts = zonedFormatter.formatToParts(date);
  const get = (type: 'year' | 'month') =>
    parseInt(parts.find((p) => p.type === type)!.value, 10);
  return { year: get('year'), month: get('month') - 1 };
}

export function getCurrentFiscalYear(): string {
  const { year, month } = zonedYearMonth(new Date());

  // Fiscal year starts Feb 1, so Jan is still previous FY
  // FY26 = Feb 2025 - Jan 2026
  const fiscalYear = month >= 1 ? year + 1 : year;
  return `FY${fiscalYear.toString().slice(-2)}`;
}

export function getFiscalYearOptions(): string[] {
  const currentFY = getCurrentFiscalYear();
  const currentNum = parseInt(currentFY.slice(2));

  // Return current year, plus 2 years before and 1 year after
  const years: string[] = [];
  for (let i = currentNum - 1; i <= currentNum + 2; i++) {
    years.push(`FY${i.toString().padStart(2, '0')}`);
  }
  return years;
}

export interface FiscalPeriod {
  fiscalYear: string;
  quarter: Quarter;
}

/**
 * Fiscal year + quarter to prefill when creating a new event.
 * Aug 2026 -> { fiscalYear: 'FY27', quarter: 'Q3' }
 */
export function getCurrentPeriod(): FiscalPeriod {
  return {
    fiscalYear: getCurrentFiscalYear(),
    quarter: getCurrentQuarter(),
  };
}

export function getCurrentQuarter(): Quarter {
  const { month } = zonedYearMonth(new Date());

  // MongoDB FY: Q1=Feb-Apr, Q2=May-Jul, Q3=Aug-Oct, Q4=Nov-Jan
  if (month >= 1 && month <= 3) return 'Q1';
  if (month >= 4 && month <= 6) return 'Q2';
  if (month >= 7 && month <= 9) return 'Q3';
  return 'Q4';
}
