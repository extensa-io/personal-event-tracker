import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { db } from './setup';
import { escapeRegex, parseAttendeeSearch, emptyAttendeeSearch, searchSpecification, validateSearchSpecification } from '@/lib/attendeeSearch';
import { isNavigationItemActive } from '@/components/Navigation';
import { getAttendeeProfile, searchAttendeeDirectory } from '@/server/repositories/attendeeDirectoryRepository';
import { GET } from '@/app/api/attendees/route';
import { createMockRequest, createTestApiKey, authHeader } from './helpers';

function filters(overrides: Partial<ReturnType<typeof emptyAttendeeSearch>>) {
  return validateSearchSpecification(searchSpecification({ ...emptyAttendeeSearch(), ...overrides }));
}
const companyFilter = (company: string) => filters({ profileGroups: [[{ field: 'company', match: 'contains', terms: [company] }]] });
const seniorFilter = (extra = {}) => filters({ profileGroups: [[{ field: 'company', match: 'contains', terms: ['Manulife'] }], [{ field: 'jobTitle', match: 'words', terms: ['senior', 'sr'] }]], ...extra });
const badgeFilter = () => filters({ region: 'LATAM', fiscalYear: 'FY27', minBadgesExclusive: 2 });

describe('validated attendee search specifications', () => {
  it('describes location as event participation', () => {
    expect(filters({ city: 'montreal' }).interpreted).toContain('Confirmed attendance at an event in montreal (not residence)');
  });
  it('does not reinterpret phrases in explicit literal mode', () => {
    expect(parseAttendeeSearch('Manulife junior employees')).toMatchObject({ text: 'Manulife junior employees', profileGroups: [] });
  });
  it('escapes regex metacharacters', () => {
    expect(escapeRegex('a.*[b]')).toBe('a\\.\\*\\[b\\]');
  });
  it('keeps event routes under Events active', () => {
    expect(isNavigationItemActive('/events/abc', '/')).toBe(true);
    expect(isNavigationItemActive('/events', '/')).toBe(false);
  });
});

describe('MongoDB attendee directory', () => {
  let aliceId: ObjectId;
  let bobId: ObjectId;
  beforeEach(async () => {
    aliceId = new ObjectId(); bobId = new ObjectId();
    await db.collection('attendees').insertMany([
      { _id: aliceId, name: 'Alice Example', emails: ['alice@example.com', 'alice@rbc.ca'], company: 'RBC Financial', jobTitle: 'Engineer' },
      { _id: bobId, name: 'Bob Example', emails: ['bob@example.com'], company: 'Acme', jobTitle: 'Analyst' },
    ]);
    await db.collection('events').insertOne({
      name: 'Montreal LATAM FY27', location: { city: 'Montreal', region: 'LATAM', virtual: false }, period: { date: '2026-06-01', fiscalYear: 'FY27', quarter: 'Q1' },
      attendeeListSource: 'imported', eventAttendees: [{ attendeeId: aliceId, engagement: 'premium' }, { attendeeId: bobId, engagement: 'meaningful' }],
      sessions: [{ badges: ['A', 'B', 'C'].map(suffix => ({ name: `Badge ${suffix}`, link: `https://skills.example/learn/course/course-${suffix}/badge` })) }],
      badgedUsers: [{ name: 'Alice Example', emails: ['alice@rbc.ca'], badges: ['Badge A', 'Badge B', 'Badge C'] }],
    });
  });

  it('searches name, alias email, company and title with stable bounded pages', async () => {
    expect((await searchAttendeeDirectory(parseAttendeeSearch('alice@rbc.ca'), 1)).rows[0].id).toBe(aliceId.toString());
    expect((await searchAttendeeDirectory(companyFilter('RBC'), 1)).rows[0].id).toBe(aliceId.toString());
    expect((await searchAttendeeDirectory(parseAttendeeSearch('Engineer'), 1)).rows[0].id).toBe(aliceId.toString());
    expect((await searchAttendeeDirectory(parseAttendeeSearch(''), 9999)).page).toBe(400);
    expect((await searchAttendeeDirectory(parseAttendeeSearch(''), 1)).rows.map(row => row.name)).toEqual(['Alice Example', 'Bob Example']);
  });

  it('sorts by latest event date before pagination and keeps missing dates last', async () => {
    const extra = await db.collection('attendees').insertMany(Array.from({ length: 26 }, (_, i) => ({ name: `Z Person ${String(i).padStart(2, '0')}`, emails: [], company: 'Recent', jobTitle: '' })));
    await db.collection('events').insertOne({ name: 'Newest event', period: { date: '2026-12-01' }, attendeeListSource: 'imported', eventAttendees: Object.values(extra.insertedIds).map(attendeeId => ({ attendeeId, engagement: 'premium' })) });
    await db.collection('events').insertOne({ name: 'Badge usage only', period: { date: '2027-01-01' }, attendeeListSource: 'badge-derived', eventAttendees: [] });
    const first = await searchAttendeeDirectory(parseAttendeeSearch(''), 1);
    const second = await searchAttendeeDirectory(parseAttendeeSearch(''), 2);
    expect(first.rows).toHaveLength(25);
    expect(first.rows.every(row => row.latestEvent?.name === 'Newest event')).toBe(true);
    expect(second.rows[0].latestEvent?.name).toBe('Newest event');
    expect(second.rows[1].latestEvent?.date).toBe('2026-06-01');
    expect(second.rows[1].id).toBe(aliceId.toString());
    expect((await searchAttendeeDirectory(filters({ city: 'Montreal' }), 1)).rows[0].latestEvent?.name).toBe('Montreal LATAM FY27');
  });

  it('shows an unknown-source roster event without treating it as confirmed geographic participation', async () => {
    await db.collection('events').insertOne({ name: 'Unknown-source roster', period: { date: '2026-08-12' }, location: { city: 'Bogota' },
      attendeeListSource: 'unknown', eventAttendees: [{ attendeeId: aliceId, engagement: 'premium' }], badgedUsers: [],
    });
    const found = await searchAttendeeDirectory(companyFilter('RBC'), 1);
    expect(found.rows[0].latestEvent).toMatchObject({ name: 'Unknown-source roster', date: '2026-08-12' });
    expect(found.rows[0].participationCount).toBe(2);
    expect((await searchAttendeeDirectory(filters({ city: 'Bogota' }), 1)).total).toBe(0);
  });

  it('compiles generic company/title terms and abbreviations in unscoped and scoped paths', async () => {
    const result = await db.collection('attendees').insertMany([
      { name: 'A Sr', company: 'Manulife', jobTitle: 'Sr Full Stack Software Engineer', emails: [] },
      { name: 'B Senior', company: 'Manulife', jobTitle: 'Senior Software Engineer', emails: [] },
      { name: 'C SR.', company: 'Manulife', jobTitle: 'SR. Developer', emails: [] },
      { name: 'D Junior', company: 'Manulife', jobTitle: 'Junior Engineer', emails: [] },
      { name: 'E Jr.', company: 'Manulife', jobTitle: 'Jr. Developer', emails: [] },
      { name: 'F CEO', company: 'Manulife', jobTitle: 'CEO', emails: [] },
      { name: 'G Other', company: 'Acme', jobTitle: 'Senior Engineer', emails: [] },
      { name: 'H Missing', company: 'Manulife', emails: [] },
      { name: 'I Substring', company: 'Manulife', jobTitle: 'Seniorish Engineer', emails: [] },
    ]);
    const matchingIds = [0, 1, 2].map(i => result.insertedIds[i]);
    expect((await searchAttendeeDirectory(seniorFilter(), 1)).rows.map(r => r.id)).toEqual(matchingIds.map(id => id.toString()));
    const junior = filters({ profileGroups: [[{ field: 'company', match: 'contains', terms: ['Manulife'] }], [{ field: 'jobTitle', match: 'words', terms: ['junior', 'jr'] }]] });
    expect((await searchAttendeeDirectory(junior, 1)).total).toBe(2);
    await db.collection<{ name: string; eventAttendees: { attendeeId: ObjectId; engagement: string }[] }>('events').updateOne({ name: 'Montreal LATAM FY27' }, { $push: { eventAttendees: { $each: matchingIds.map(attendeeId => ({ attendeeId, engagement: 'premium' })) } } });
    expect((await searchAttendeeDirectory(seniorFilter({ city: 'Montreal' }), 1)).total).toBe(3);
    expect((await searchAttendeeDirectory(seniorFilter({ minBadgesExclusive: 2, region: 'LATAM', fiscalYear: 'FY27' }), 1)).total).toBe(0);
    await db.collection('attendees').updateOne({ _id: aliceId }, { $set: { company: 'Manulife', jobTitle: 'Sr Engineer' } });
    expect((await searchAttendeeDirectory(seniorFilter({ minBadgesExclusive: 2, region: 'LATAM', fiscalYear: 'FY27' }), 1)).rows.map(r => r.id)).toEqual([aliceId.toString()]);
  });

  it('finds employer affiliation via corporate email domains in both DB and scoped paths', async () => {
    const inserted = await db.collection('attendees').insertMany([
      { name: 'Domain BR', emails: ['person@despegar.com.br'], company: '', jobTitle: 'Engineer' },
      { name: 'Domain COM', emails: ['person@despegar.com'], company: '', jobTitle: 'Engineer' },
      { name: 'Domain alias', emails: ['personal@example.com', 'person@staff.despegar.ca'], company: '', jobTitle: 'Engineer' },
      { name: 'Company only', emails: ['person@example.com'], company: 'Despegar', jobTitle: 'Engineer' },
      { name: 'Local part', emails: ['despegar@example.com'], company: '', jobTitle: 'Engineer' },
      { name: 'Lookalike', emails: ['person@notdespegar.com', 'person@despegar.com.evil.org'], company: '', jobTitle: 'Engineer' },
      { name: 'Missing', company: '', jobTitle: 'Engineer' },
    ]);
    const query = filters({ profileGroups: [[{ field: 'company', match: 'contains', terms: ['Despegar'] }, { field: 'emails', match: 'domain', terms: ['despegar'] }]] });
    expect(query.interpreted[0]).toBe('Company contains “Despegar” OR Email domain matches “despegar”');
    expect((await searchAttendeeDirectory(query, 1)).total).toBe(4);
    expect((await searchAttendeeDirectory(filters({ profileGroups: [[{ field: 'emails', match: 'domain', terms: ['despegar.com'] }]] }), 1)).total).toBe(1);
    const ids = [0, 1, 2, 3, 4, 5].map(i => inserted.insertedIds[i]);
    await db.collection<{ name: string; eventAttendees: { attendeeId: ObjectId; engagement: string }[] }>('events').updateOne({ name: 'Montreal LATAM FY27' }, { $push: { eventAttendees: { $each: ids.map(attendeeId => ({ attendeeId, engagement: 'premium' })) } } });
    expect((await searchAttendeeDirectory({ ...query, city: 'Montreal' }, 1)).total).toBe(4);
    expect((await searchAttendeeDirectory({ ...query, city: 'Montreal', maxBadgesInclusive: 0 }, 1)).total).toBe(4);
  });

  it('handles arbitrary title/name OR clauses, literal values and multiple AND groups', async () => {
    const query = filters({ profileGroups: [[{ field: 'company', match: 'contains', terms: ['RBC', 'Acme'] }], [
      { field: 'jobTitle', match: 'words', terms: ['engineer'] }, { field: 'name', match: 'contains', terms: ['Bob'] },
    ]] });
    expect((await searchAttendeeDirectory(query, 1)).total).toBe(2);
    expect((await searchAttendeeDirectory(filters({ profileGroups: [[{ field: 'company', match: 'contains', terms: ['.*'] }]] }), 1)).total).toBe(0);
    expect((await searchAttendeeDirectory(filters({ profileGroups: [[{ field: 'company', match: 'equals', terms: ['RBC'] }]] }), 1)).total).toBe(0);
  });

  it('filters location/FY/quarter/event/plan/modality and lower/upper badge bounds', async () => {
    expect((await searchAttendeeDirectory(filters({ city: 'Montreal' }), 1)).total).toBe(2);
    const badges = await searchAttendeeDirectory(badgeFilter(), 1);
    expect(badges.rows.map(r => r.id)).toEqual([aliceId.toString()]);
    expect(badges.rows[0].badgeCount).toBe(3);
    expect((await searchAttendeeDirectory(filters({ maxBadgesInclusive: 0 }), 1)).rows.map(r => r.id)).toEqual([bobId.toString()]);
    expect((await searchAttendeeDirectory(filters({ minBadgesExclusive: 2, maxBadgesInclusive: 3, quarter: 'Q1', virtual: false, eventName: 'Montreal' }), 1)).total).toBe(1);
    const event = await db.collection('events').findOne({ name: 'Montreal LATAM FY27' });
    await db.collection('enablementPlans').insertOne({ name: 'Engineering Enablement', eventIds: [event!._id] });
    expect((await searchAttendeeDirectory(filters({ planName: 'Engineering' }), 1)).total).toBe(2);
    expect((await searchAttendeeDirectory(filters({ planName: 'Unknown' }), 1)).total).toBe(0);
    await db.collection('events').updateOne({ _id: event!._id }, { $set: { 'location.country': 'Brazil' } });
    expect((await searchAttendeeDirectory(filters({ country: 'Brazil' }), 1)).total).toBe(2);
    expect((await searchAttendeeDirectory(filters({ country: 'Brazil', minBadgesExclusive: 2 }), 1)).total).toBe(1);
    expect((await searchAttendeeDirectory(filters({ country: 'Canada' }), 1)).total).toBe(0);
  });

  it('labels participation separately from badge-only evidence', async () => {
    expect((await getAttendeeProfile(aliceId.toString()))?.history[0]).toMatchObject({ participation: 'confirmed', badgeUsage: true });
    await db.collection('events').insertOne({ name: 'Badge only', attendeeListSource: 'badge-derived', eventAttendees: [{ attendeeId: aliceId, engagement: 'premium' }], badgedUsers: [] });
    expect((await getAttendeeProfile(aliceId.toString()))?.history.find(e => e.eventName === 'Badge only')?.participation).toBe('badge-derived');
  });

  it('requires authorization and executes explicit literal or validated specs without AI', async () => {
    expect((await GET(createMockRequest('/api/attendees'))).status).toBe(401);
    const key = await createTestApiKey();
    const allowed = await GET(createMockRequest('/api/attendees?q=RBC&mode=literal', { headers: authHeader(key) }));
    expect(allowed.status).toBe(200);
    expect((await allowed.json()).rows[0].id).toBe(aliceId.toString());
    const params = new URLSearchParams({ spec: JSON.stringify(searchSpecification(companyFilter('RBC'))) });
    const compiled = await GET(createMockRequest(`/api/attendees?${params}`, { headers: authHeader(key) }));
    expect(compiled.status).toBe(200);
    expect((await compiled.json()).rows[0].id).toBe(aliceId.toString());
  });
});
