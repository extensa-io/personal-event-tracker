export type ProfileSearchField = 'name' | 'emails' | 'company' | 'jobTitle';
export interface ProfileSearchClause {
  field: ProfileSearchField;
  match: 'contains' | 'equals' | 'words' | 'domain';
  terms: string[];
}

/** AND between groups; OR within each group/term list. No executable MongoDB syntax. */
export interface AttendeeSearchQuery {
  text: string;
  company: string | null;
  city: string | null;
  country?: string | null;
  region: 'LATAM' | 'AMER' | 'EMEA' | null;
  fiscalYear: string | null;
  minBadgesExclusive: number | null;
  maxBadgesInclusive?: number | null;
  quarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4' | null;
  eventName?: string | null;
  planName?: string | null;
  virtual?: boolean | null;
  profileGroups?: ProfileSearchClause[][];
  interpreted: string[];
}

export function emptyAttendeeSearch(): AttendeeSearchQuery {
  return { text: '', company: null, city: null, country: null, region: null, fiscalYear: null, minBadgesExclusive: null,
    maxBadgesInclusive: null, quarter: null, eventName: null, planName: null, virtual: null, profileGroups: [], interpreted: [] };
}

/** Literal search is explicit; natural-language interpretation lives on the server. */
export function parseAttendeeSearch(input: string): AttendeeSearchQuery {
  const text = input.trim().slice(0, 200);
  return { ...emptyAttendeeSearch(), text, interpreted: text ? [`Profile text contains “${text}”`] : [] };
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function clausePattern(clause: ProfileSearchClause): string {
  return clause.terms.map(term => {
    const escaped = escapeRegex(term);
    // Domain-only matching: never match display names, email local parts or
    // lookalike labels such as notacme.com / acme.com.evil.org.
    if (clause.match === 'domain') return term.includes('.')
      ? `@(?:[a-z0-9-]+\\.)*${escaped}$`
      : `@(?:[a-z0-9-]+\\.)*${escaped}\\.(?:[a-z]{2,63}|(?:com|co|org|net)\\.[a-z]{2})$`;
    return clause.match === 'equals' ? `^${escaped}$` : clause.match === 'words'
      ? `(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])` : escaped;
  }).join('|');
}

const labels: Record<ProfileSearchField, string> = { name: 'Name', emails: 'Email', company: 'Company', jobTitle: 'Job title' };
export function describeAttendeeSearch(query: AttendeeSearchQuery): string[] {
  const filters = (query.profileGroups ?? []).map(group => group.map(clause =>
    `${clause.match === 'domain' ? 'Email domain' : labels[clause.field]} ${clause.match === 'domain' ? 'matches' : clause.match === 'equals' ? 'equals' : clause.match === 'words' ? 'includes words' : 'contains'} ${clause.terms.map(term => `“${term}”`).join(' or ')}`
  ).join(' OR '));
  if (query.city) filters.push(`Confirmed attendance at an event in ${query.city} (not residence)`);
  if (query.country) filters.push(`Confirmed attendance at an event in ${query.country} (not employment location)`);
  if (query.region) filters.push(`Event region: ${query.region}`);
  if (query.fiscalYear) filters.push(`Event fiscal year: ${query.fiscalYear}`);
  if (query.quarter) filters.push(`Event quarter: ${query.quarter}`);
  if (query.eventName) filters.push(`Event name contains “${query.eventName}”`);
  if (query.planName) filters.push(`Plan name contains “${query.planName}”`);
  if (query.virtual !== null && query.virtual !== undefined) filters.push(query.virtual ? 'Virtual events' : 'In-person events');
  if (query.minBadgesExclusive !== null && query.maxBadgesInclusive === query.minBadgesExclusive + 1) filters.push(`Exactly ${query.maxBadgesInclusive} distinct badges in matching events`);
  else {
    if (query.minBadgesExclusive !== null && query.minBadgesExclusive >= 0) filters.push(`At least ${query.minBadgesExclusive + 1} distinct badges in matching events`);
    if (query.maxBadgesInclusive != null) filters.push(`At most ${query.maxBadgesInclusive} distinct badges in matching events`);
  }
  return filters;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid search specification');
  return value as Record<string, unknown>;
}
function allowKeys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error('Unsupported search field');
}
function nullableString(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 100 || /[\x00-\x1f]/.test(value)) throw new Error('Invalid search value');
  return value.trim();
}

/** Strict server-side validation. The model/client can supply data only, never operators/code. */
export function validateSearchSpecification(input: unknown): AttendeeSearchQuery {
  const spec = object(input);
  allowKeys(spec, ['profileGroups', 'city', 'country', 'region', 'fiscalYear', 'quarter', 'eventName', 'planName', 'virtual', 'minBadgesExclusive', 'maxBadgesInclusive']);
  if (!Array.isArray(spec.profileGroups) || spec.profileGroups.length > 8) throw new Error('Invalid profile filters');
  const profileGroups = spec.profileGroups.map(rawGroup => {
    if (!Array.isArray(rawGroup) || !rawGroup.length || rawGroup.length > 6) throw new Error('Invalid filter group');
    return rawGroup.map(rawClause => {
      const clause = object(rawClause);
      allowKeys(clause, ['field', 'match', 'terms']);
      if (typeof clause.field !== 'string' || typeof clause.match !== 'string' || !['name', 'emails', 'company', 'jobTitle'].includes(clause.field) || !['contains', 'equals', 'words', 'domain'].includes(clause.match)) throw new Error('Invalid profile clause');
      if (!Array.isArray(clause.terms) || !clause.terms.length || clause.terms.length > 6) throw new Error('Invalid search terms');
      const terms = clause.terms.map(term => {
        const value = nullableString(term);
        if (!value) throw new Error('Empty search term');
        return value;
      });
      if (clause.match === 'domain' && (clause.field !== 'emails' || terms.some(term =>
        term.length > 253 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i.test(term)
      ))) throw new Error('Invalid email domain filter');
      return { field: clause.field as ProfileSearchField, match: clause.match as ProfileSearchClause['match'], terms };
    });
  });
  const query: AttendeeSearchQuery = { ...emptyAttendeeSearch(), profileGroups,
    city: nullableString(spec.city), country: nullableString(spec.country ?? null), eventName: nullableString(spec.eventName), planName: nullableString(spec.planName),
    fiscalYear: nullableString(spec.fiscalYear) };
  if (query.fiscalYear && !/^FY\d{2}$/.test(query.fiscalYear)) throw new Error('Invalid fiscal year');
  if (spec.region !== null && (typeof spec.region !== 'string' || !['LATAM', 'AMER', 'EMEA'].includes(spec.region))) throw new Error('Invalid event region');
  if (spec.quarter !== null && (typeof spec.quarter !== 'string' || !['Q1', 'Q2', 'Q3', 'Q4'].includes(spec.quarter))) throw new Error('Invalid quarter');
  if (spec.virtual !== null && typeof spec.virtual !== 'boolean') throw new Error('Invalid event modality');
  query.region = spec.region as AttendeeSearchQuery['region'];
  query.quarter = spec.quarter as AttendeeSearchQuery['quarter'];
  query.virtual = spec.virtual as boolean | null;
  for (const key of ['minBadgesExclusive', 'maxBadgesInclusive'] as const) {
    const value = spec[key];
    if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < (key === 'minBadgesExclusive' ? -1 : 0) || value > 10000)) throw new Error('Invalid badge bound');
    query[key] = value as number | null;
  }
  if (query.minBadgesExclusive !== null && query.maxBadgesInclusive != null && query.minBadgesExclusive >= query.maxBadgesInclusive) throw new Error('Contradictory badge bounds');
  query.interpreted = describeAttendeeSearch(query);
  return query;
}

export function searchSpecification(query: AttendeeSearchQuery) {
  return { profileGroups: query.profileGroups ?? [], city: query.city, country: query.country ?? null, region: query.region, fiscalYear: query.fiscalYear,
    quarter: query.quarter ?? null, eventName: query.eventName ?? null, planName: query.planName ?? null, virtual: query.virtual ?? null,
    minBadgesExclusive: query.minBadgesExclusive, maxBadgesInclusive: query.maxBadgesInclusive ?? null };
}
