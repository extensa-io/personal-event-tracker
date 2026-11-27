import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { db } from './setup';
import { escapeRegex, parseAttendeeSearch } from '@/lib/attendeeSearch';
import { isNavigationItemActive } from '@/components/Navigation';
import { getAttendeeProfile, searchAttendeeDirectory } from '@/server/repositories/attendeeDirectoryRepository';
import { GET } from '@/app/api/attendees/route';
import { createMockRequest, createTestApiKey, authHeader } from './helpers';

describe('attendee search parsing', () => {
  it('parses Montreal as an event location, not residence', () => {
    expect(parseAttendeeSearch('People from montreal')).toMatchObject({ city: 'montreal', company: null, interpreted: ['Confirmed attendance at an event in montreal (not where someone lives)'] });
  });
  it('parses a badge count with region and fiscal year', () => {
    expect(parseAttendeeSearch('people who earned more than 2 badges in LATAM FY27')).toMatchObject({ region: 'LATAM', fiscalYear: 'FY27', minBadgesExclusive: 2, city: null });
  });
  it('parses a company query', () => {
    expect(parseAttendeeSearch('RBC employees')).toMatchObject({ company: 'RBC', text: '' });
  });
  it('treats regex metacharacters as literal text', () => {
    expect(escapeRegex('a.*[b]')).toBe('a\\.\\*\\[b\\]');
  });
  it('keeps event routes under Events active, but not for unrelated paths', () => {
    expect(isNavigationItemActive('/events/abc', '/')).toBe(true);
    expect(isNavigationItemActive('/events', '/')).toBe(false);
    expect(isNavigationItemActive('/plans/abc', '/plans')).toBe(true);
  });
});

describe('MongoDB attendee directory', () => {
  let aliceId: ObjectId;
  let bobId: ObjectId;
  beforeEach(async () => {
    aliceId = new ObjectId();
    bobId = new ObjectId();
    await db.collection('attendees').insertMany([
      { _id: aliceId, name: 'Alice Example', emails: ['alice@example.com', 'alice@rbc.ca'], company: 'RBC Financial', jobTitle: 'Engineer' },
      { _id: bobId, name: 'Bob Example', emails: ['bob@example.com'], company: 'Acme', jobTitle: 'Analyst' },
    ]);
    await db.collection('events').insertOne({
      name: 'Montreal LATAM FY27', location: { city: 'Montreal', region: 'LATAM' }, period: { date: '2026-06-01', fiscalYear: 'FY27' },
      attendeeListSource: 'imported', eventAttendees: [{ attendeeId: aliceId, engagement: 'premium' }, { attendeeId: bobId, engagement: 'meaningful' }],
      sessions: [{ badges: [{ name: 'Badge A', link: 'https://skills.example/learn/course/course-a/badge' }, { name: 'Badge B', link: 'https://skills.example/learn/course/course-b/badge' }, { name: 'Badge C', link: 'https://skills.example/learn/course/course-c/badge' }] }],
      badgedUsers: [{ name: 'Alice Example', emails: ['alice@rbc.ca'], badges: ['Badge A', 'Badge B', 'Badge C'] }],
    });
  });

  it('searches name, alias email, and company on the server with stable bounded pages', async () => {
    expect((await searchAttendeeDirectory(parseAttendeeSearch('alice@rbc.ca'), 1)).rows[0].id).toBe(aliceId.toString());
    expect((await searchAttendeeDirectory(parseAttendeeSearch('RBC employees'), 1)).rows[0].id).toBe(aliceId.toString());
    expect((await searchAttendeeDirectory(parseAttendeeSearch(''), 9999)).page).toBe(400);
    const first = await searchAttendeeDirectory(parseAttendeeSearch(''), 1);
    expect(first.rows.map(row => row.name)).toEqual(['Alice Example', 'Bob Example']);
  });

  it('filters event location and FY badge counts, using distinct course definitions', async () => {
    const cityResults = await searchAttendeeDirectory(parseAttendeeSearch('People from montreal'), 1);
    expect(cityResults.rows.map(row => row.id)).toEqual([aliceId.toString(), bobId.toString()]);
    const badgeResults = await searchAttendeeDirectory(parseAttendeeSearch('people who earned more than 2 badges in LATAM FY27'), 1);
    expect(badgeResults.rows.map(row => row.id)).toEqual([aliceId.toString()]);
    expect(badgeResults.rows[0].badgeCount).toBe(3);
  });

  it('labels attendance source and shows badge usage without claiming badge-only attendance', async () => {
    const profile = await getAttendeeProfile(aliceId.toString());
    expect(profile?.history[0]).toMatchObject({ participation: 'confirmed', badgeUsage: true, badges: ['Badge A', 'Badge B', 'Badge C'] });
    await db.collection('events').insertOne({
      name: 'Badge link only', location: { city: 'Remote', region: 'AMER' }, period: { date: '2025-01-01', fiscalYear: 'FY25' },
      attendeeListSource: 'badge-derived', attendeeListImported: false, eventAttendees: [{ attendeeId: aliceId, engagement: 'premium' }],
      badgedUsers: [{ name: 'Alice', emails: ['alice@example.com'], badges: ['Badge X'] }],
    });
    const updated = await getAttendeeProfile(aliceId.toString());
    expect(updated?.history.find(item => item.eventName === 'Badge link only')?.participation).toBe('badge-derived');
  });

  it('requires authorization for attendee search', async () => {
    const denied = await GET(createMockRequest('/api/attendees'));
    expect(denied.status).toBe(401);
    const key = await createTestApiKey();
    const allowed = await GET(createMockRequest('/api/attendees?q=RBC&page=1', { headers: authHeader(key) }));
    expect(allowed.status).toBe(200);
    expect((await allowed.json()).rows[0].id).toBe(aliceId.toString());
  });
});
