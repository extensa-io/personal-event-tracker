export const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;
export type Quarter = (typeof QUARTERS)[number];

export function getCurrentFiscalYear(): string {
  const now = new Date();
  const month = now.getMonth();
  const year = now.getFullYear();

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

export function getCurrentQuarter(): Quarter {
  const now = new Date();
  const month = now.getMonth();

  // MongoDB FY: Q1=Feb-Apr, Q2=May-Jul, Q3=Aug-Oct, Q4=Nov-Jan
  if (month >= 1 && month <= 3) return 'Q1';
  if (month >= 4 && month <= 6) return 'Q2';
  if (month >= 7 && month <= 9) return 'Q3';
  return 'Q4';
}
