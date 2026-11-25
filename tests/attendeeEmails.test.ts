import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import {
  upsertAttendee,
  attachEmailsToAttendee,
  countBadgesFromAttendees,
  getBadgeDuplicateReviewGroups,
  findEventsWithBadgeDuplicateReview,
  isDuplicateKeyError,
} from '@/server/repositories/attendeeRepository';
import type { IAttendee } from '@/server/models/attendee';

/**
 * These exercise the unique index on `attendees.emails`. The index is what
 * stops one person becoming two records; every write path has to cope with it
 * rather than throw.
 */
async function attendees() {
  const db = await getDb();
  return db.collection<IAttendee>('attendees');
}

beforeEach(async () => {
  // setup.ts clears documents between tests but leaves indexes in place.
  // Must mirror src/scripts/indexes.ts, partial filter included.
  const coll = await attendees();
  await coll.createIndex(
    { emails: 1 },
    { name: 'emails_1', unique: true, partialFilterExpression: { emails: { $type: 'string' } } }
  );
});

describe('attendees.emails unique index', () => {
  it('rejects the same address on two documents', async () => {
    const coll = await attendees();
    await coll.insertOne({ name: 'A', emails: ['dup@example.com'], company: '', jobTitle: '' });

    let caught: unknown;
    try {
      await coll.insertOne({ name: 'B', emails: ['dup@example.com'], company: '', jobTitle: '' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeDefined();
    expect(isDuplicateKeyError(caught)).toBe(true);
    expect(await coll.countDocuments()).toBe(1);
  });

  it('allows documents with no emails to coexist', async () => {
    // Without the partial filter these collide: an empty array indexes as a
    // single `undefined` key, so only one such document could exist.
    const coll = await attendees();
    await coll.insertOne({ name: 'A', emails: [], company: '', jobTitle: '' });
    await coll.insertOne({ name: 'B', emails: [], company: '', jobTitle: '' });
    expect(await coll.countDocuments()).toBe(2);
  });

  it('still rejects a duplicate address when empty-email documents exist', async () => {
    const coll = await attendees();
    await coll.insertOne({ name: 'Empty', emails: [], company: '', jobTitle: '' });
    await coll.insertOne({ name: 'A', emails: ['dup@example.com'], company: '', jobTitle: '' });

    let caught: unknown;
    try {
      await coll.insertOne({ name: 'B', emails: ['dup@example.com'], company: '', jobTitle: '' });
    } catch (err) {
      caught = err;
    }
    expect(isDuplicateKeyError(caught)).toBe(true);
  });
});

describe('upsertAttendee', () => {
  it('returns the existing record instead of creating a second one', async () => {
    const first = await upsertAttendee({
      name: 'Ana Medina', email: 'ana@example.com', company: '', jobTitle: '',
    });
    const second = await upsertAttendee({
      name: 'Ana Medina Zuleta', email: 'ana@example.com', company: 'Acme', jobTitle: '',
    });

    expect(second.toString()).toBe(first.toString());
    const coll = await attendees();
    expect(await coll.countDocuments()).toBe(1);
  });

  it('matches on any of an attendee\'s addresses', async () => {
    const id = await upsertAttendee({
      name: 'Jaime Leal', email: 'jaime.leal@corp.com', company: '', jobTitle: '',
    });
    await attachEmailsToAttendee(id, ['jafelepa@hotmail.com']);

    const again = await upsertAttendee({
      name: 'Jaime Leal', email: 'jafelepa@hotmail.com', company: '', jobTitle: '',
    });
    expect(again.toString()).toBe(id.toString());
  });

  it('normalises case so a variant cannot slip past the index', async () => {
    const first = await upsertAttendee({
      name: 'Case Test', email: 'Mixed.Case@Example.com', company: '', jobTitle: '',
    });
    const second = await upsertAttendee({
      name: 'Case Test', email: 'mixed.case@example.com', company: '', jobTitle: '',
    });

    expect(second.toString()).toBe(first.toString());
    const coll = await attendees();
    expect(await coll.countDocuments()).toBe(1);
    expect((await coll.findOne({}))!.emails).toEqual(['mixed.case@example.com']);
  });
});

describe('countBadgesFromAttendees', () => {
  it('counts each badge once per attendee across duplicate earner email aliases', async () => {
    const attendeeId = await upsertAttendee({
      name: 'Jose Adan Martinez Gonzalez',
      email: 'adan@example.com',
      company: '',
      jobTitle: '',
    });
    await attachEmailsToAttendee(attendeeId, ['alias@example.com']);

    const count = await countBadgesFromAttendees(
      [{ attendeeId, engagement: 'premium' }],
      [
        { emails: ['adan@example.com'], badges: ['Indexing Fundamentals'] },
        { emails: ['alias@example.com'], badges: ['Indexing Fundamentals'] },
      ]
    );

    expect(count).toBe(1);
  });

  it('counts duplicate earner identities separately when a reviewer assigns them to different attendees', async () => {
    const firstId = await upsertAttendee({ name: 'First', email: 'first@example.com', company: '', jobTitle: '' });
    const secondId = await upsertAttendee({ name: 'Second', email: 'second@example.com', company: '', jobTitle: '' });
    const badgeUsers = [
      { emails: ['first@example.com'], badges: ['Indexing Fundamentals'] },
      { emails: ['second@example.com'], badges: ['Indexing Fundamentals'] },
    ];
    const rows = [
      { attendeeId: firstId, engagement: 'premium' as const },
      { attendeeId: secondId, engagement: 'premium' as const },
    ];

    const count = await countBadgesFromAttendees(rows, badgeUsers, [
      { emails: ['first@example.com'], attendeeId: firstId.toString() },
      { emails: ['second@example.com'], attendeeId: secondId.toString() },
    ]);

    expect(count).toBe(2);
  });

  it('finds event IDs with unresolved duplicate badge-earner attribution', async () => {
    const attendeeId = await upsertAttendee({ name: 'Shared', email: 'one@example.com', company: '', jobTitle: '' });
    await attachEmailsToAttendee(attendeeId, ['two@example.com']);
    const eventId = new ObjectId();
    const flagged = await findEventsWithBadgeDuplicateReview([{
      _id: eventId,
      eventAttendees: [{ attendeeId, engagement: 'premium' }],
      attendeeListSource: 'imported',
      unlinkedEarners: [{ name: 'Outside', emails: ['outside@example.com'], badges: ['Indexing'] }],
      badgedUsers: [
        { name: 'One', emails: ['one@example.com'], badges: ['Indexing'] },
        { name: 'Two', emails: ['two@example.com'], badges: ['Indexing'] },
      ],
    }]);
    expect(flagged.has(eventId.toString())).toBe(true);

    const resolved = await findEventsWithBadgeDuplicateReview([{
      _id: eventId,
      eventAttendees: [{ attendeeId, engagement: 'premium' }],
      badgedUsers: [
        { name: 'One', emails: ['one@example.com'], badges: ['Indexing'] },
        { name: 'Two', emails: ['two@example.com'], badges: ['Indexing'] },
      ],
      attendeeListSource: 'imported',
      badgeEarnerAssignments: [
        { emails: ['one@example.com'], attendeeId: attendeeId.toString() },
        { emails: ['two@example.com'], attendeeId: attendeeId.toString() },
      ],
    }]);
    expect(resolved.has(eventId.toString())).toBe(false);
  });

  it('finds multiple unreviewed earner identities matched to one roster attendee', async () => {
    const attendeeId = await upsertAttendee({ name: 'Shared', email: 'one@example.com', company: '', jobTitle: '' });
    await attachEmailsToAttendee(attendeeId, ['two@example.com']);
    const groups = await getBadgeDuplicateReviewGroups(
      [{ attendeeId, engagement: 'premium' }],
      [
        { name: 'Earner One', emails: ['one@example.com'], badges: ['Indexing'] },
        { name: 'Earner Two', emails: ['two@example.com'], badges: ['Indexing'] },
      ]
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].attendeeId).toBe(attendeeId.toString());
    expect(groups[0].earners).toHaveLength(2);
  });

  it('counts different badge types for the same attendee separately', async () => {
    const attendeeId = await upsertAttendee({
      name: 'Ana', email: 'ana@example.com', company: '', jobTitle: '',
    });

    const count = await countBadgesFromAttendees(
      [{ attendeeId, engagement: 'premium' }],
      [
        { emails: ['ana@example.com'], badges: ['Indexing Fundamentals'] },
        { emails: ['ana@example.com'], badges: ['Data Modeling'] },
      ]
    );

    expect(count).toBe(2);
  });
});

describe('attachEmailsToAttendee', () => {
  it('adds addresses nobody else owns', async () => {
    const id = await upsertAttendee({
      name: 'Solo', email: 'solo@example.com', company: '', jobTitle: '',
    });

    const result = await attachEmailsToAttendee(id, ['alias@example.com']);

    expect(result.added).toEqual(['alias@example.com']);
    expect(result.conflicts).toEqual([]);
    const coll = await attendees();
    expect((await coll.findOne({ _id: id }))!.emails.sort())
      .toEqual(['alias@example.com', 'solo@example.com']);
  });

  it('skips an address another attendee already owns, and reports it', async () => {
    const target = await upsertAttendee({
      name: 'Target', email: 'target@example.com', company: '', jobTitle: '',
    });
    const owner = await upsertAttendee({
      name: 'Owner', email: 'taken@example.com', company: '', jobTitle: '',
    });

    const result = await attachEmailsToAttendee(target, ['taken@example.com', 'free@example.com']);

    expect(result.added).toEqual(['free@example.com']);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].email).toBe('taken@example.com');
    expect(result.conflicts[0].ownedBy.toString()).toBe(owner.toString());

    const coll = await attendees();
    // The owner keeps it; the target does not gain it.
    expect((await coll.findOne({ _id: target }))!.emails).not.toContain('taken@example.com');
    expect((await coll.findOne({ _id: owner }))!.emails).toContain('taken@example.com');
  });

  it('is a no-op when the attendee already holds the address', async () => {
    const id = await upsertAttendee({
      name: 'Same', email: 'same@example.com', company: '', jobTitle: '',
    });

    const result = await attachEmailsToAttendee(id, ['SAME@example.com']);

    expect(result.conflicts).toEqual([]);
    const coll = await attendees();
    expect((await coll.findOne({ _id: id }))!.emails).toEqual(['same@example.com']);
  });

  it('ignores blank input without touching the document', async () => {
    const id = await upsertAttendee({
      name: 'Blank', email: 'blank@example.com', company: '', jobTitle: '',
    });

    const result = await attachEmailsToAttendee(id, ['', '   ']);

    expect(result).toEqual({ added: [], conflicts: [] });
  });

  it('accepts a string id as well as an ObjectId', async () => {
    const id = await upsertAttendee({
      name: 'Str', email: 'str@example.com', company: '', jobTitle: '',
    });

    const result = await attachEmailsToAttendee(id.toString(), ['str2@example.com']);
    expect(result.added).toEqual(['str2@example.com']);
    expect(ObjectId.isValid(id)).toBe(true);
  });
});
