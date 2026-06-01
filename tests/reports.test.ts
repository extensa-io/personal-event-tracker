import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { resolveScopeToEvents, aggregateAttendees, computeScopeStats } from '@/lib/report-scope';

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
  });
});
