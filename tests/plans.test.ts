import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { recalculatePlanAttendees } from '@/lib/plans';

describe('recalculatePlanAttendees', () => {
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
    virtual: boolean;
    attendeeIds?: ObjectId[];
    badgedUsers?: { name: string; emails: string[]; badges: string[] }[];
  }): Promise<ObjectId> {
    const result = await db.collection('events').insertOne({
      name: opts.virtual ? 'Virtual Event' : 'In-Person Event',
      location: { virtual: opts.virtual, city: 'NYC', country: 'USA' },
      eventAttendees: (opts.attendeeIds || []).map(id => ({ attendeeId: id, engagement: 'premium' })),
      badgedUsers: opts.badgedUsers || [],
    });
    return result.insertedId;
  }

  async function insertPlan(eventIds: ObjectId[]): Promise<ObjectId> {
    const result = await db.collection('enablementPlans').insertOne({
      name: 'Test Plan',
      eventIds,
      createdAt: new Date(),
    });
    return result.insertedId;
  }

  async function getPlanAttendees(planId: ObjectId) {
    const plan = await db.collection('enablementPlans').findOne({ _id: planId });
    return plan!.planAttendees as Array<{
      name: string; email: string; score: number; hybrid: boolean;
      badges: string[]; eventIds: ObjectId[];
    }>;
  }

  // ─── Scoring ──────────────────────────────────────────────────────────────

  it('scores 2 pts for attending one event', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.score).toBe(2);
  });

  it('scores 1 extra pt per additional event attended', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid1 = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const eid2 = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const eid3 = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const pid = await insertPlan([eid1, eid2, eid3]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.score).toBe(4); // 2 + 1 + 1
  });

  it('scores 3 pts for earning the first badge', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['Badge A'] }],
    });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.score).toBe(5); // 2 (event) + 3 (first badge)
  });

  it('scores 1 extra pt per additional badge earned', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['A', 'B', 'C'] }],
    });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.score).toBe(7); // 2 (event) + 3 (first badge) + 1 + 1 (extra badges)
  });

  it('combines event and badge scores correctly', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid1 = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['A', 'B'] }],
    });
    const eid2 = await insertEvent({ virtual: false, attendeeIds: [aid] });
    const pid = await insertPlan([eid1, eid2]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.score).toBe(7); // (1+2 events) + (2+2 badges) = 3 + 4
  });

  // ─── Hybrid flag ──────────────────────────────────────────────────────────

  it('marks attendee as hybrid when they attended both virtual and in-person events', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const virt = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const inps = await insertEvent({ virtual: false, attendeeIds: [aid] });
    const pid = await insertPlan([virt, inps]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.hybrid).toBe(true);
  });

  it('does not mark as hybrid when only virtual events', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.hybrid).toBe(false);
  });

  it('does not mark as hybrid when only in-person events', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid = await insertEvent({ virtual: false, attendeeIds: [aid] });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.hybrid).toBe(false);
  });

  it('only considers events in the plan for hybrid detection', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    // In-person event is NOT in the plan
    await insertEvent({ virtual: false, attendeeIds: [aid] });
    const virtEid = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const pid = await insertPlan([virtEid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.hybrid).toBe(false);
  });

  // ─── Badge linking ────────────────────────────────────────────────────────

  it('links badges to attendee via email match', async () => {
    const aid = await insertAttendee('Alice Smith', 'alice@test.com');
    const eid = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['MongoDB Basics'] }],
    });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.badges).toContain('MongoDB Basics');
  });

  it('deduplicates badges earned across multiple events', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid1 = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['Badge A', 'Badge B'] }],
    });
    const eid2 = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['Badge B', 'Badge C'] }],
    });
    const pid = await insertPlan([eid1, eid2]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.badges).toHaveLength(3); // A, B, C (B deduped)
    expect(a.badges).toContain('Badge A');
    expect(a.badges).toContain('Badge B');
    expect(a.badges).toContain('Badge C');
  });

  it('does not assign badges to attendee if email does not match', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid = await insertEvent({
      virtual: true,
      attendeeIds: [aid],
      badgedUsers: [{ name: 'Bob', emails: ['bob@test.com'], badges: ['Badge A'] }],
    });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const [a] = await getPlanAttendees(pid);
    expect(a.badges).toHaveLength(0);
  });

  // ─── Deduplication & merging ──────────────────────────────────────────────

  it('deduplicates attendees across multiple events in the plan', async () => {
    const aid = await insertAttendee('Alice', 'alice@test.com');
    const eid1 = await insertEvent({ virtual: true, attendeeIds: [aid] });
    const eid2 = await insertEvent({ virtual: false, attendeeIds: [aid] });
    const pid = await insertPlan([eid1, eid2]);

    await recalculatePlanAttendees(pid.toString());

    const attendees = await getPlanAttendees(pid);
    expect(attendees).toHaveLength(1);
    expect(attendees[0].eventIds).toHaveLength(2);
  });

  it('includes all attendees across all events', async () => {
    const aid1 = await insertAttendee('Alice', 'alice@test.com');
    const aid2 = await insertAttendee('Bob', 'bob@test.com');
    const eid1 = await insertEvent({ virtual: true, attendeeIds: [aid1] });
    const eid2 = await insertEvent({ virtual: true, attendeeIds: [aid2] });
    const pid = await insertPlan([eid1, eid2]);

    await recalculatePlanAttendees(pid.toString());

    const attendees = await getPlanAttendees(pid);
    expect(attendees).toHaveLength(2);
  });

  // ─── Sorting ──────────────────────────────────────────────────────────────

  it('sorts by score descending', async () => {
    const aid1 = await insertAttendee('Alice', 'alice@test.com');
    const aid2 = await insertAttendee('Bob', 'bob@test.com');

    // Alice: 1 event + 1 badge = 5pts; Bob: 1 event = 2pts
    const eid = await insertEvent({
      virtual: true,
      attendeeIds: [aid1, aid2],
      badgedUsers: [{ name: 'Alice', emails: ['alice@test.com'], badges: ['Badge A'] }],
    });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const attendees = await getPlanAttendees(pid);
    expect(attendees[0].name).toBe('Alice');
    expect(attendees[1].name).toBe('Bob');
  });

  it('sorts alphabetically by name when scores are equal', async () => {
    const carolId = await insertAttendee('Carol', 'carol@test.com');
    const adamId = await insertAttendee('Adam', 'adam@test.com');
    const eid = await insertEvent({ virtual: true, attendeeIds: [carolId, adamId] });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const attendees = await getPlanAttendees(pid);
    expect(attendees[0].name).toBe('Adam');
    expect(attendees[1].name).toBe('Carol');
  });

  // ─── Edge cases ───────────────────────────────────────────────────────────

  it('handles plan with no attendees', async () => {
    const eid = await insertEvent({ virtual: true, attendeeIds: [] });
    const pid = await insertPlan([eid]);

    await recalculatePlanAttendees(pid.toString());

    const attendees = await getPlanAttendees(pid);
    expect(attendees).toHaveLength(0);
  });

  it('handles plan with no events', async () => {
    const pid = await insertPlan([]);

    await recalculatePlanAttendees(pid.toString());

    const attendees = await getPlanAttendees(pid);
    expect(attendees).toHaveLength(0);
  });

  it('does nothing for a non-existent plan', async () => {
    await expect(recalculatePlanAttendees(new ObjectId().toString())).resolves.not.toThrow();
  });
});
