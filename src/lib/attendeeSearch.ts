export interface AttendeeSearchQuery {
  text: string;
  company: string | null;
  city: string | null;
  region: 'LATAM' | 'AMER' | 'EMEA' | null;
  fiscalYear: string | null;
  minBadgesExclusive: number | null;
  interpreted: string[];
}

/** Deterministic, explainable natural-language parsing; never executes user text as Mongo syntax. */
export function parseAttendeeSearch(input: string): AttendeeSearchQuery {
  const text = input.trim().slice(0, 200);
  const regionMatch = text.match(/\b(LATAM|AMER|EMEA)\b/i);
  const fyMatch = text.match(/\bFY\s?('?(?:\d{2}|20\d{2}))\b/i);
  const badgeMatch = text.match(/\b(?:earned|with)\s+(?:more than|over)\s+(\d+)\s+badges?\b/i)
    ?? text.match(/\bmore than\s+(\d+)\s+badges?\b/i);
  const cityMatch = text.match(/\b(?:from|in|at)\s+([a-z][a-z .'-]{1,40}?)(?=\s+(?:in|at|for|during|with|who|that|and)\b|[,?]|$)/i);
  const companyMatch = text.match(/\b([a-z0-9&.' -]{2,50}?)\s+employees?\b/i)
    ?? text.match(/\b(?:employees?|staff)\s+(?:at|from|of)\s+([a-z0-9&.' -]{2,50}?)(?=\s+(?:in|at|for|during|with|who|that|and)\b|[,?]|$)/i);

  const region = (regionMatch?.[1]?.toUpperCase() as AttendeeSearchQuery['region']) ?? null;
  const fiscalYearRaw = fyMatch?.[1]?.replaceAll("'", '') ?? null;
  const fiscalYear = fiscalYearRaw
    ? `FY${fiscalYearRaw.length === 4 ? fiscalYearRaw.slice(-2) : fiscalYearRaw}`
    : null;
  const minBadgesExclusive = badgeMatch ? Math.min(Number(badgeMatch[1]), 1000) : null;
  let city = cityMatch?.[1]?.trim().replace(/\s+/g, ' ') ?? null;
  if (city && (/^(?:more than|over|at least|exactly)\b/i.test(city) || /\b(?:LATAM|AMER|EMEA|FY\s?'?\d{2,4})\b/i.test(city))) city = null;
  let company = companyMatch?.[1]?.trim().replace(/\s+/g, ' ') ?? null;
  if (company) company = company.replace(/[.,?]+$/, '').trim();

  const interpreted: string[] = [];
  if (company) interpreted.push(`Company contains “${company}”`);
  if (city) interpreted.push(`Confirmed attendance at an event in ${city} (not where someone lives)`);
  if (region) interpreted.push(`Event region: ${region}`);
  if (fiscalYear) interpreted.push(`Event fiscal year: ${fiscalYear}`);
  if (minBadgesExclusive !== null) interpreted.push(`More than ${minBadgesExclusive} distinct badges earned in matching events`);

  let freeText = text
    .replace(/\b(?:earned|with)\s+(?:more than|over)\s+\d+\s+badges?\b/i, ' ')
    .replace(/\bmore than\s+\d+\s+badges?\b/i, ' ')
    .replace(/\bFY\s?'?(?:\d{2}|20\d{2})\b/i, ' ')
    .replace(/\b(?:LATAM|AMER|EMEA)\b/i, ' ')
    .replace(/\b(?:people|attendees?|employees?|staff)\s+(?:at|from|of|who)\s+/i, ' ')
    .replace(/\b(?:from|in|at)\s+[a-z][a-z .'-]{1,40}?(?=\s+(?:in|at|for|during|with|who|that|and)\b|[,?]|$)/i, ' ')
    .replace(/\b[a-z0-9&.' -]{2,50}?\s+employees?\b/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (company || city || region || fiscalYear || minBadgesExclusive !== null) freeText = '';

  return { text: freeText, company, city, region, fiscalYear, minBadgesExclusive, interpreted };
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
