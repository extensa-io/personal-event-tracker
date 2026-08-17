import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { resolveScopeToEvents, aggregateAttendees, computeScopeStats, applyPresenterFilter, aggregateBadges } from '@/lib/report-scope';

describe('report-scope', () => {
  let db: Awaited<ReturnType<typeof getDb>>;

  beforeEach(async () => {
    db = await getDb();
  });

  async function insertAttendee(name: string, email: string): Promise<ObjectId> {
    const result = await db.collection('attendees').insertOne({
      name,
      emails: [email.toLowerCase()],
      company: '',
      jobTitle: '',
    });
    return result.insertedId;
  }

  async function insertEvent(opts: {
    name?: string;
    virtual?: boolean;
    fiscalYear?: string;
    quarter?: string;
    date?: string;
    attendeeIds?: ObjectId[];
    badgedUsers?: { name: string; emails: string[]; badges: string[] }[];
    reportAttendees?: { total?: number; badgedAttendees?: number; totalBadges?: number };
  }): Promise<ObjectId> {
    const result = await db.collection('events').insertOne({
      name: opts.name ?? 'Test Event',
      location: { virtual: opts.virtual ?? false, city: 'NYC', country: 'USA' },
      period: {
        date: opts.date ?? '2026-01-01',
        fiscalYear: opts.fiscalYear ?? 'FY27',
        quarter: opts.quarter ?? 'Q1',
      },
      status: 'Completed',
      eventAttendees: (opts.attendeeIds || []).map(id => ({ attendeeId: id, engagement: 'premium' })),
      badgedUsers: opts.badgedUsers || [],
      report: { attendees: opts.reportAttendees || {} },
    });
    return result.insertedId;
  }

  async function insertPlan(eventIds: ObjectId[]): Promise<ObjectId> {
    const result = await db.collection('enablementPlans').insertOne({
      name: 'Test Plan', eventIds, createdAt: new Date(),
    });
    return result.insertedId;
  }

  describe('resolveScopeToEvents', () => {
    it('returns events matching a period filter (FY only)', async () => {
      const e1 = await insertEvent({ name: 'A', fiscalYear: 'FY27', quarter: 'Q1' });
      const e2 = await insertEvent({ name: 'B', fiscalYear: 'FY27', quarter: 'Q2' });
      await insertEvent({ name: 'C', fiscalYear: 'FY26', quarter: 'Q4' });

      const events = await resolveScopeToEvents({ type: 'period', fiscalYear: 'FY27' });
      const ids = events.map(e => e._id!.toString()).sort();
      expect(ids).toEqual([e1.toString(), e2.toString()].sort());
    });

    it('returns events matching a period filter (FY + quarter)', async () => {
      const e1 = await insertEvent({ fiscalYear: 'FY27', quarter: 'Q1' });
      await insertEvent({ fiscalYear: 'FY27', quarter: 'Q2' });

      const events = await resolveScopeToEvents({ type: 'period', fiscalYear: 'FY27', quarter: 'Q1' });
      expect(events.map(e => e._id!.toString())).toEqual([e1.toString()]);
    });

    it('returns union of plan events and standalone events for custom scope', async () => {
      const planEvent = await insertEvent({ name: 'P' });
      const standalone = await insertEvent({ name: 'S' });
      const planId = await insertPlan([planEvent]);

      const events = await resolveScopeToEvents({
        type: 'custom',
        planIds: [planId],
        eventIds: [standalone],
      });

      const ids = events.map(e => e._id!.toString()).sort();
      expect(ids).toEqual([planEvent.toString(), standalone.toString()].sort());
    });

    it('dedupes events that are in both a selected plan and the eventIds list', async () => {
      const evt = await insertEvent({});
      const planId = await insertPlan([evt]);

      const events = await resolveScopeToEvents({
        type: 'custom',
        planIds: [planId],
        eventIds: [evt],
      });

      expect(events.map(e => e._id!.toString())).toEqual([evt.toString()]);
    });

    it('returns empty array for custom scope with no selections', async () => {
      const events = await resolveScopeToEvents({ type: 'custom', planIds: [], eventIds: [] });
      expect(events).toEqual([]);
    });
  });

  describe('aggregateAttendees', () => {
    it('dedupes an attendee who appears in two events across scope', async () => {
      const aid = await insertAttendee('Alice', 'alice@test.com');
      const e1 = await insertEvent({ attendeeIds: [aid] });
      const e2 = await insertEvent({ attendeeIds: [aid] });
      const events = await db.collection('events').find({ _id: { $in: [e1, e2] } }).toArray();

      const result = await aggregateAttendees(events as never);
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('Alice');
      expect(result[0].eventIds).toHaveLength(2);
    });

    it('marks attendees as hybrid when they attended both virtual and in-person events', async () => {
      const aid = await insertAttendee('Bob', 'bob@test.com');
      const eV = await insertEvent({ attendeeIds: [aid], virtual: true });
      const eIP = await insertEvent({ attendeeIds: [aid], virtual: false });
      const events = await db.collection('events').find({ _id: { $in: [eV, eIP] } }).toArray();

      const result = await aggregateAttendees(events as never);
      expect(result[0].hybrid).toBe(true);
    });

    it('attaches badges to an attendee by email intersection across events', async () => {
      const aid = await insertAttendee('Carol', 'carol@test.com');
      const e1 = await insertEvent({
        attendeeIds: [aid],
        badgedUsers: [{ name: 'Carol', emails: ['carol@test.com'], badges: ['b1'] }],
      });
      const e2 = await insertEvent({
        attendeeIds: [aid],
        badgedUsers: [{ name: 'Carol', emails: ['carol@test.com'], badges: ['b2'] }],
      });
      const events = await db.collection('events').find({ _id: { $in: [e1, e2] } }).toArray();

      const result = await aggregateAttendees(events as never);
      expect(result[0].badges.sort()).toEqual(['b1', 'b2']);
    });
  });

  describe('applyPresenterFilter', () => {
    async function insertEventWithSessions(opts: {
      sessions: { presenterName: string; badges?: { name: string; totalEarned: number }[] }[];
      attendeeIds?: ObjectId[];
      badgedUsers?: { name: string; emails: string[]; badges: string[] }[];
    }): Promise<ObjectId> {
      const result = await db.collection('events').insertOne({
        name: 'Test Event',
        location: { virtual: false, city: 'NYC', country: 'USA' },
        period: { date: '2026-01-01', fiscalYear: 'FY27', quarter: 'Q1' },
        status: 'Completed',
        sessions: opts.sessions.map(s => ({
          presenter: { name: s.presenterName, role: 'Developer Advocate' },
          badges: (s.badges || []).map(b => ({ name: b.name, link: 'x', totalEarned: b.totalEarned })),
        })),
        eventAttendees: (opts.attendeeIds || []).map(id => ({ attendeeId: id, engagement: 'premium' })),
        badgedUsers: opts.badgedUsers || [],
        report: { attendees: {} },
      });
      return result.insertedId;
    }

    it('excludes events with no sessions by the named presenter', async () => {
      const eHasHer = await insertEventWithSessions({ sessions: [{ presenterName: 'Néstor Daza' }] });
      const eOther = await insertEventWithSessions({ sessions: [{ presenterName: 'Diana Esteves' }] });

      const events = await db.collection('events').find({ _id: { $in: [eHasHer, eOther] } }).toArray();
      const filtered = await applyPresenterFilter(events as never, 'Néstor Daza');

      expect(filtered.map(e => e._id!.toString())).toEqual([eHasHer.toString()]);
    });

    it('keeps multi-session event if at least one session is by the presenter', async () => {
      const e = await insertEventWithSessions({
        sessions: [
          { presenterName: 'Néstor Daza' },
          { presenterName: 'Diana Esteves' },
        ],
      });
      const events = await db.collection('events').find({ _id: e }).toArray();
      const filtered = await applyPresenterFilter(events as never, 'Néstor Daza');
      expect(filtered).toHaveLength(1);
    });

    it('rescopes totalBadges to only presenter sessions', async () => {
      const e = await insertEventWithSessions({
        sessions: [
          { presenterName: 'Néstor Daza', badges: [{ name: 'badge-a', totalEarned: 50 }] },
          { presenterName: 'Diana Esteves', badges: [{ name: 'badge-b', totalEarned: 30 }] },
        ],
      });
      const events = await db.collection('events').find({ _id: e }).toArray();
      const filtered = await applyPresenterFilter(events as never, 'Néstor Daza');
      expect(filtered[0].report?.attendees?.totalBadges).toBe(50);
    });

    it('filters badgedUsers to only badges from presenter sessions', async () => {
      const e = await insertEventWithSessions({
        sessions: [
          { presenterName: 'Néstor Daza', badges: [{ name: 'badge-a', totalEarned: 1 }] },
          { presenterName: 'Diana Esteves', badges: [{ name: 'badge-b', totalEarned: 1 }] },
        ],
        badgedUsers: [
          { name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a', 'badge-b'] },
          { name: 'Bob', emails: ['bob@x.com'], badges: ['badge-b'] },
        ],
      });
      const events = await db.collection('events').find({ _id: e }).toArray();
      const filtered = await applyPresenterFilter(events as never, 'Néstor Daza');
      // Bob disappears (no badge-a). Alice keeps only badge-a.
      expect(filtered[0].badgedUsers).toEqual([
        { name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a'] },
      ]);
    });

    it('recomputes badgedAttendees and badgesByAttendees against presenter badges only', async () => {
      const alice = await insertAttendee('Alice', 'alice@x.com');
      const bob = await insertAttendee('Bob', 'bob@x.com');
      const e = await insertEventWithSessions({
        sessions: [
          { presenterName: 'Néstor Daza', badges: [{ name: 'badge-a', totalEarned: 1 }] },
          { presenterName: 'Diana Esteves', badges: [{ name: 'badge-b', totalEarned: 1 }] },
        ],
        attendeeIds: [alice, bob],
        badgedUsers: [
          { name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a'] },
          { name: 'Bob', emails: ['bob@x.com'], badges: ['badge-b'] },
        ],
      });
      const events = await db.collection('events').find({ _id: e }).toArray();
      const filtered = await applyPresenterFilter(events as never, 'Néstor Daza');

      // Only Alice earned a badge from Néstor's session.
      expect(filtered[0].report?.attendees?.badgedAttendees).toBe(1);
      expect(filtered[0].report?.attendees?.badgesByAttendees).toBe(1);
    });

    it('attaches sessionCount but does not filter when presenter is undefined', async () => {
      const e = await insertEventWithSessions({
        sessions: [{ presenterName: 'Diana Esteves' }, { presenterName: 'Néstor Daza' }],
      });
      const events = await db.collection('events').find({ _id: e }).toArray();
      const filtered = await applyPresenterFilter(events as never, undefined);
      expect(filtered).toHaveLength(1);
      expect(filtered[0].sessionCount).toBe(2);
    });

    it('sets sessionCount to the count of presenter sessions only', async () => {
      const e = await insertEventWithSessions({
        sessions: [
          { presenterName: 'Néstor Daza' },
          { presenterName: 'Néstor Daza' },
          { presenterName: 'Diana Esteves' },
        ],
      });
      const events = await db.collection('events').find({ _id: e }).toArray();
      const filtered = await applyPresenterFilter(events as never, 'Néstor Daza');
      expect(filtered[0].sessionCount).toBe(2);
    });
  });

  describe('computeScopeStats', () => {
    it('sums totalBadges across events', async () => {
      const e1 = await insertEvent({ reportAttendees: { totalBadges: 50 } });
      const e2 = await insertEvent({ reportAttendees: { totalBadges: 30 } });
      const events = await db.collection('events').find({ _id: { $in: [e1, e2] } }).toArray();

      const stats = computeScopeStats(events as never, []);
      expect(stats.totalBadges).toBe(80);
      expect(stats.eventCount).toBe(2);
    });

    it('counts unique attendees as the length of the aggregated array', async () => {
      const aid1 = await insertAttendee('A', 'a@x.com');
      const aid2 = await insertAttendee('B', 'b@x.com');
      const e1 = await insertEvent({ attendeeIds: [aid1, aid2] });
      const events = await db.collection('events').find({ _id: e1 }).toArray();
      const attendees = await aggregateAttendees(events as never);

      const stats = computeScopeStats(events as never, attendees);
      expect(stats.uniqueAttendees).toBe(2);
    });

    it('aggregateBadges sums totalEarned and counts unique attendees per badge', async () => {
      const alice = await insertAttendee('Alice', 'alice@x.com');
      const bob = await insertAttendee('Bob', 'bob@x.com');
      const e1 = await db.collection('events').insertOne({
        name: 'E1',
        location: { virtual: false, city: 'NYC', country: 'USA' },
        period: { date: '2026-01-01', fiscalYear: 'FY27', quarter: 'Q1' },
        status: 'Completed',
        sessions: [
          { presenter: { name: 'Néstor Daza', role: 'DA' }, badges: [{ name: 'badge-a', link: '', totalEarned: 10 }] },
        ],
        eventAttendees: [{ attendeeId: alice, engagement: 'premium' }, { attendeeId: bob, engagement: 'premium' }],
        badgedUsers: [
          { name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a'] },
          { name: 'Bob', emails: ['bob@x.com'], badges: ['badge-a'] },
        ],
        report: { attendees: {} },
      });
      const e2 = await db.collection('events').insertOne({
        name: 'E2',
        location: { virtual: false, city: 'NYC', country: 'USA' },
        period: { date: '2026-01-02', fiscalYear: 'FY27', quarter: 'Q1' },
        status: 'Completed',
        sessions: [
          { presenter: { name: 'Néstor Daza', role: 'DA' }, badges: [{ name: 'badge-a', link: '', totalEarned: 5 }] },
          { presenter: { name: 'Néstor Daza', role: 'DA' }, badges: [{ name: 'badge-b', link: '', totalEarned: 3 }] },
        ],
        eventAttendees: [{ attendeeId: alice, engagement: 'premium' }],
        badgedUsers: [
          { name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a', 'badge-b'] },
        ],
        report: { attendees: {} },
      });

      const events = await db.collection('events').find({ _id: { $in: [e1.insertedId, e2.insertedId] } }).toArray();
      const scoped = await applyPresenterFilter(events as never, undefined);
      const attendees = await aggregateAttendees(scoped);
      const badges = await aggregateBadges(scoped, attendees);

      const badgeA = badges.find(b => b.name === 'badge-a')!;
      const badgeB = badges.find(b => b.name === 'badge-b')!;
      expect(badgeA.totalEarned).toBe(15); // 10 + 5
      expect(badgeA.badgedAttendees).toBe(2); // Alice + Bob
      expect(badgeB.totalEarned).toBe(3);
      expect(badgeB.badgedAttendees).toBe(1); // Alice only
    });

    it('aggregateBadges breaks each badge down by event', async () => {
      const alice = await insertAttendee('Alice', 'alice@x.com');
      const bob = await insertAttendee('Bob', 'bob@x.com');
      const e1 = await db.collection('events').insertOne({
        name: 'E1',
        location: { virtual: false, city: 'NYC', country: 'USA' },
        period: { date: '2026-01-01', fiscalYear: 'FY27', quarter: 'Q1' },
        status: 'Completed',
        sessions: [{ presenter: { name: 'Néstor Daza', role: 'DA' }, badges: [{ name: 'badge-a', link: '', totalEarned: 10 }] }],
        eventAttendees: [{ attendeeId: alice, engagement: 'premium' }, { attendeeId: bob, engagement: 'premium' }],
        badgedUsers: [
          { name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a'] },
          { name: 'Bob', emails: ['bob@x.com'], badges: ['badge-a'] },
        ],
        report: { attendees: {} },
      });
      const e2 = await db.collection('events').insertOne({
        name: 'E2',
        location: { virtual: false, city: 'NYC', country: 'USA' },
        period: { date: '2026-01-02', fiscalYear: 'FY27', quarter: 'Q1' },
        status: 'Completed',
        sessions: [{ presenter: { name: 'Néstor Daza', role: 'DA' }, badges: [{ name: 'badge-a', link: '', totalEarned: 5 }] }],
        eventAttendees: [{ attendeeId: alice, engagement: 'premium' }],
        badgedUsers: [{ name: 'Alice', emails: ['alice@x.com'], badges: ['badge-a'] }],
        report: { attendees: {} },
      });

      const events = await db.collection('events').find({ _id: { $in: [e1.insertedId, e2.insertedId] } }).toArray();
      const scoped = await applyPresenterFilter(events as never, undefined);
      const attendees = await aggregateAttendees(scoped);
      const badges = await aggregateBadges(scoped, attendees);

      const badgeA = badges.find(b => b.name === 'badge-a')!;
      expect(badgeA.byEvent.map(r => [r.eventName, r.totalEarned, r.badgedAttendees])).toEqual([
        ['E1', 10, 2],
        ['E2', 5, 1],
      ]);
      // Alice earned badge-a at both events but counts once at plan level.
      expect(badgeA.badgedAttendees).toBe(2);
      expect(badgeA.totalEarned).toBe(15);
    });

    it('sums sessionCount across events when set', async () => {
      const e1 = await insertEvent({});
      const e2 = await insertEvent({});
      const events = await db.collection('events').find({ _id: { $in: [e1, e2] } }).toArray();
      const scoped = events.map(e => ({ ...e, sessionCount: 3 }));

      const stats = computeScopeStats(scoped as never, []);
      expect(stats.sessionCount).toBe(6);
    });
  });
});
