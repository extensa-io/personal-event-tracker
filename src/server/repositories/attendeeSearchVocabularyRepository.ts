import { getDb } from '@/lib/db';
import { escapeRegex } from '@/lib/attendeeSearch';

export interface VocabularyRequest {
  affiliations: string[];
  titles: string[];
  locations: string[];
}
export interface SearchVocabulary {
  affiliations: { companies: string[]; domains: string[] };
  titles: string[];
  locations: { city: string; country: string; region: string }[];
  limits: { domainMinimumProfiles: number; truncated: boolean };
}

export function validateVocabularyRequest(input: unknown): VocabularyRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid vocabulary request');
  const request = input as Record<string, unknown>;
  if (Object.keys(request).some(key => !['affiliations', 'titles', 'locations'].includes(key))) throw new Error('Unsupported vocabulary field');
  const result: VocabularyRequest = { affiliations: [], titles: [], locations: [] };
  for (const key of ['affiliations', 'titles', 'locations'] as const) {
    const terms = request[key];
    if (!Array.isArray(terms) || terms.length > 6 || terms.some(term => typeof term !== 'string' || !term.trim() || term.length > 60 || /[@\x00-\x1f]/.test(term))) throw new Error('Invalid vocabulary terms');
    result[key] = terms.map(term => (term as string).trim());
  }
  return result;
}

/** Private records never leave this repository. Returns bounded vocabulary only.
 * Domains need >=3 active profiles to avoid revealing a lone personal account.
 * No attendee names, full emails, IDs, source evidence or individual counts returned.
 */
export async function lookupAttendeeSearchVocabulary(request: VocabularyRequest): Promise<SearchVocabulary> {
  const db = await getDb();
  const regex = (terms: string[]) => terms.map(escapeRegex).join('|');
  const active = { status: { $ne: 'merged' } };
  const aggregateOptions = { maxTimeMS: 4000 };
  const affiliationPattern = regex(request.affiliations);
  const titlePattern = regex(request.titles);
  const locationPattern = regex(request.locations);
  const [companies, domains, titles, locations] = await Promise.all([
    request.affiliations.length ? db.collection('attendees').aggregate<{ value: string }>([
      { $match: { ...active, company: { $regex: affiliationPattern, $options: 'i' } } },
      { $group: { _id: '$company' } }, { $sort: { _id: 1 } }, { $limit: 31 }, { $project: { _id: 0, value: '$_id' } },
    ], aggregateOptions).toArray() : [],
    request.affiliations.length ? db.collection('attendees').aggregate<{ value: string }>([
      { $match: active }, { $unwind: '$emails' },
      { $project: { attendeeId: '$_id', domain: { $toLower: { $arrayElemAt: [{ $split: ['$emails', '@'] }, -1] } } } },
      { $match: { domain: { $regex: affiliationPattern, $options: 'i' } } },
      { $group: { _id: '$domain', people: { $addToSet: '$attendeeId' } } },
      { $match: { $expr: { $gte: [{ $size: '$people' }, 3] }, _id: { $regex: '^[a-z0-9.-]+\\.[a-z]{2,63}$' } } },
      { $sort: { _id: 1 } }, { $limit: 31 }, { $project: { _id: 0, value: '$_id' } },
    ], aggregateOptions).toArray() : [],
    request.titles.length ? db.collection('attendees').aggregate<{ value: string }>([
      { $match: { ...active, jobTitle: { $regex: titlePattern, $options: 'i' } } },
      { $group: { _id: '$jobTitle' } }, { $sort: { _id: 1 } }, { $limit: 41 }, { $project: { _id: 0, value: '$_id' } },
    ], aggregateOptions).toArray() : [],
    request.locations.length ? db.collection('events').aggregate<{ city: string; country: string; region: string }>([
      { $match: { $or: ['city', 'country', 'region'].map(field => ({ [`location.${field}`]: { $regex: locationPattern, $options: 'i' } })) } },
      { $group: { _id: { city: '$location.city', country: '$location.country', region: '$location.region' } } },
      { $sort: { '_id.country': 1, '_id.city': 1 } }, { $limit: 31 },
      { $project: { _id: 0, city: '$_id.city', country: '$_id.country', region: '$_id.region' } },
    ], aggregateOptions).toArray() : [],
  ]);
  // Clamp stored text as well as result sizes. Imported vocabulary is untrusted data.
  const safe = (value: unknown): string => typeof value === 'string' ? value.replace(/[\x00-\x1f]/g, ' ').slice(0, 100) : '';
  return {
    affiliations: { companies: companies.slice(0, 30).map(row => safe(row.value)), domains: domains.slice(0, 30).map(row => safe(row.value)) },
    titles: titles.slice(0, 40).map(row => safe(row.value)),
    locations: locations.slice(0, 30).map(row => ({ city: safe(row.city), country: safe(row.country), region: safe(row.region) })),
    limits: { domainMinimumProfiles: 3, truncated: companies.length > 30 || domains.length > 30 || titles.length > 40 || locations.length > 30 },
  };
}
