import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import {
  compensateAttendeeMerge,
  IdentityReconciliationError,
  mergeAttendees,
  previewEmailOverlapMerge,
  resolveCanonicalAttendeeId,
} from '@/server/repositories/attendeeIdentityRepository';

async function seedAttendee(email: string, name = email) {
  const db = await getDb();
  const result = await db.collection('attendees').insertOne({
    name, emails: [email], company: '', jobTitle: '', revision: 0,
  });
  return result.insertedId;
}

async function seedEvent(attendeeIds: ObjectId[]) {
  const db = await getDb();
  const result = await db.collection('events').insertOne({
    name: `Event ${new ObjectId()}`,
    eventAttendees: attendeeIds.map(attendeeId => ({ attendeeId, engagement: 'meaningful' })),
    attendeeIdentityRevision: 0,
  });
  return result.insertedId;
}

function mergeInput(ids: ObjectId[], key = `merge-${new ObjectId()}`) {
  return {
    attendeeIds: ids.map(id => id.toHexString()),
    expectedRevisions: Object.fromEntries(ids.map(id => [id.toHexString(), 0])),
    idempotencyKey: key,
    actorId: 'admin:test',
    reason: 'Exact email overlap fixture',
  };
}

beforeEach(async () => {
  const db = await getDb();
  await db.collection('attendees').createIndex(
    { emails: 1 },
    { name: 'emails_1', unique: true, partialFilterExpression: { emails: { $type: 'string' } } },
  );
  await db.collection('attendeeIdentityChanges').createIndex({ idempotencyKey: 1 }, { unique: true });
});

describe('canonical attendee reconciliation', () => {
  it('previews a transitive exact-email component, aliases, event and plan impact', async () => {
    const db = await getDb();
    const a = await seedAttendee('a@example.com', 'Alex One');
    const b = await seedAttendee('b@example.com', 'Alex Two');
    const c = await seedAttendee('c@example.com', 'Alex Three');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: a }, { $addToSet: { emails: 'b@example.com' } });
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'c@example.com' } });
    await seedEvent([a, b]);
    await db.collection('enablementPlans').insertOne({
      name: 'Fixture', eventIds: [], createdAt: new Date(),
      planAttendees: [{ attendeeId: c, name: 'Alex Three', email: 'c@example.com', eventIds: [], badges: [], score: 0, hybrid: false }],
    });

    const preview = await previewEmailOverlapMerge([a, c]);
    expect(preview.attendeeIds.map(id => id.toHexString())).toEqual([a, b, c].map(id => id.toHexString()).sort());
    expect(preview.canonicalId.toHexString()).toBe(preview.attendeeIds[0].toHexString());
    expect(preview.aliases).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
    expect(preview.affectedEvents).toBe(1);
    expect(preview.affectedPlans).toBe(1);
    expect(preview.blockers).toEqual([]);
    expect(preview.canonicalId.toHexString()).toBe(preview.attendeeIds[0].toHexString());
  });

  it('merges exact shared emails, unions aliases and repoints/deduplicates event and plan refs', async () => {
    const db = await getDb();
    const a = await seedAttendee('shared@example.com', 'Alex');
    const b = await seedAttendee('other@example.com', 'Alex A');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'shared@example.com' } });
    await db.collection('attendees').updateOne({ _id: a }, { $addToSet: { emails: 'a@example.com' } });
    const eventId = await seedEvent([a, b]);
    await db.collection('events').updateOne({ _id: eventId }, {
      $set: {
        possibleMatches: [{ badgedUserName: 'Alex', badgedUserEmails: ['b@example.com'], badges: ['B'], attendeeId: b.toHexString(), attendeeName: 'Alex A', attendeeEmail: 'shared@example.com', confidence: 70 }],
        rejectedMatches: [{ attendeeId: b.toHexString(), earnerEmail: 'B@EXAMPLE.COM' }],
        badgeEarnerAssignments: [{ emails: ['shared@example.com'], attendeeId: b.toHexString() }],
      },
    });
    await db.collection('events').updateOne({ _id: eventId }, { $set: { location: { virtual: true } } });
    await db.collection('enablementPlans').insertOne({
      name: 'Plan', eventIds: [eventId], createdAt: new Date(),
      planAttendees: [a, b].map((attendeeId, index) => ({ attendeeId, name: `Alex ${index}`, email: 'shared@example.com', eventIds: [eventId], badges: [index ? 'B' : 'A'], score: 4, hybrid: index === 1 })),
    });
    const key = `merge-${new ObjectId()}`;
    const canonical = await mergeAttendees(mergeInput([b, a], key));

    expect(canonical.toHexString()).toBe([a, b].map(id => id.toHexString()).sort()[0]);
    const docs = await db.collection('attendees').find().toArray();
    const survivor = docs.find(doc => doc._id.equals(canonical))!;
    const merged = docs.find(doc => !doc._id.equals(canonical))!;
    expect(survivor.emails).toEqual(['a@example.com', 'other@example.com', 'shared@example.com']);
    expect(survivor.emailAliases.map((alias: { email: string }) => alias.email).sort()).toEqual(['a@example.com', 'other@example.com', 'shared@example.com']);
    expect(merged).toMatchObject({ status: 'merged', mergedInto: canonical, emails: [] });
    expect(await resolveCanonicalAttendeeId(merged._id).then(id => id.toHexString())).toBe(canonical.toHexString());

    const event = await db.collection('events').findOne({ _id: eventId });
    expect(event!.eventAttendees).toHaveLength(1);
    expect(event!.eventAttendees![0].attendeeId.toString()).toBe(canonical.toHexString());
    expect(event!.possibleMatches![0].attendeeId).toBe(canonical.toHexString());
    expect(event!.rejectedMatches![0]).toMatchObject({ attendeeId: canonical.toHexString(), earnerEmail: 'b@example.com' });
    expect(event!.badgeEarnerAssignments![0].attendeeId).toBe(canonical.toHexString());
    const plan = await db.collection('enablementPlans').findOne({ name: 'Plan' });
    expect(plan!.planAttendees).toHaveLength(1);
    expect(plan!.planAttendees![0].attendeeId.toString()).toBe(canonical.toHexString());
    expect(plan!.planAttendees![0].badges.sort()).toEqual(['A', 'B']);
    expect(plan!.planAttendees![0].hybrid).toBe(false);
    expect(await mergeAttendees(mergeInput([a, b], key)).then(id => id.toHexString())).toBe(canonical.toHexString());
    await expect(mergeAttendees({ ...mergeInput([a, b], key), actorId: 'different-actor' })).rejects.toMatchObject({ code: 'ALREADY_APPLIED' });
  });

  it('does not merge same-name profiles without exact email overlap', async () => {
    const a = await seedAttendee('one@example.com', 'Sam Lee');
    const b = await seedAttendee('two@example.com', 'Sam Lee');
    await expect(previewEmailOverlapMerge([a, b])).rejects.toMatchObject({ code: 'NO_EMAIL_OVERLAP' });
    await expect(mergeAttendees(mergeInput([a, b]))).rejects.toMatchObject({ code: 'NO_EMAIL_OVERLAP' });
  });

  it('requires the closure to contain a shared normalized address, not only connected profiles', async () => {
    const db = await getDb();
    const a = await seedAttendee('a@example.com');
    const b = await seedAttendee('b@example.com');
    const c = await seedAttendee('c@example.com');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: a }, { $addToSet: { emails: 'b@example.com' } });
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'c@example.com' } });
    const preview = await previewEmailOverlapMerge([a, c]);
    expect(preview.attendeeIds).toHaveLength(3);
    expect((await db.collection('attendees').findOne({ _id: a }))!.emails.sort()).toEqual(['a@example.com', 'b@example.com']);
  });

  it('refuses a merge with stale revisions or contradictory event assignments', async () => {
    const db = await getDb();
    const a = await seedAttendee('shared@example.com', 'A');
    const b = await seedAttendee('different@example.com', 'B');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'shared@example.com' } });
    const eventId = await seedEvent([a, b]);
    await db.collection('events').updateOne({ _id: eventId }, { $set: {
      badgeEarnerAssignments: [
        { emails: ['one@example.com'], attendeeId: a.toHexString() },
        { emails: ['one@example.com'], attendeeId: null },
      ],
    } });
    const preview = await previewEmailOverlapMerge([a, b]);
    expect(preview.blockers.length).toBeGreaterThan(0);
    await expect(mergeAttendees(mergeInput([a, b]))).rejects.toBeInstanceOf(IdentityReconciliationError);

    await db.collection('events').updateOne({ _id: eventId }, { $unset: { badgeEarnerAssignments: '' } });
    await db.collection('attendees').updateOne({ _id: a }, { $set: { revision: 1 } });
    await expect(mergeAttendees(mergeInput([a, b], `stale-${new ObjectId()}`))).rejects.toMatchObject({ code: 'STALE' });
  });

  it('detects redirect cycles and missing targets', async () => {
    const db = await getDb();
    const a = await seedAttendee('a@example.com');
    const b = await seedAttendee('b@example.com');
    await db.collection('attendees').updateOne({ _id: a }, { $set: { status: 'merged', mergedInto: b } });
    await db.collection('attendees').updateOne({ _id: b }, { $set: { status: 'merged', mergedInto: a } });
    await expect(resolveCanonicalAttendeeId(a)).rejects.toMatchObject({ code: 'CONFLICT' });
    const orphan = new ObjectId();
    await expect(resolveCanonicalAttendeeId(orphan)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await db.collection('attendees').updateOne({ _id: b }, { $set: { status: 'merged', mergedInto: orphan } });
    await expect(resolveCanonicalAttendeeId(b)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('compensates an untouched merge atomically and refuses ambiguous post-merge edits', async () => {
    const db = await getDb();
    const a = await seedAttendee('shared@example.com', 'A');
    const b = await seedAttendee('different@example.com', 'B');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'shared@example.com' } });
    const key = `merge-${new ObjectId()}`;
    await mergeAttendees(mergeInput([a, b], key));
    const audit = await db.collection('attendeeIdentityChanges').findOne({ idempotencyKey: key });
    const compensationKey = `split-${new ObjectId()}`;
    await compensateAttendeeMerge(key, 'admin:test', 'Fixture reversal', compensationKey);
    const docs = await db.collection('attendees').find({ _id: { $in: [a, b] } }).toArray();
    expect(docs).toHaveLength(2);
    expect(docs.every(doc => doc.status !== 'merged')).toBe(true);
    expect((await db.collection('attendeeIdentityChanges').findOne({ _id: audit!._id }))!.compensatedBy).toBeTruthy();
    expect((await db.collection('attendees').findOne({ _id: a }))!.emails).toEqual(['shared@example.com']);
    expect((await db.collection('attendees').findOne({ _id: b }))!.emails.sort()).toEqual(['different@example.com', 'shared@example.com']);
    await expect(compensateAttendeeMerge(key, 'admin:test', 'Fixture reversal', compensationKey)).resolves.toBeUndefined();

    const c = await seedAttendee('again@example.com', 'C');
    const d = await seedAttendee('different-again@example.com', 'D');
    await db.collection('attendees').updateOne({ _id: d }, { $addToSet: { emails: 'again@example.com' } });
    const second = `merge-${new ObjectId()}`;
    await mergeAttendees(mergeInput([c, d], second));
    const survivorId = [c, d].sort((x, y) => x.toHexString().localeCompare(y.toHexString()))[0];
    await db.collection('attendees').updateOne({ _id: survivorId }, { $set: { revision: 99 } });
    await expect(compensateAttendeeMerge(second, 'admin:test', 'No arbitrary undo', `split-${new ObjectId()}`))
      .rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('serializes concurrent overlapping merges and keeps a single canonical survivor', async () => {
    const db = await getDb();
    const a = await seedAttendee('race@example.com', 'A');
    const b = await seedAttendee('elsewhere@example.com', 'B');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'race@example.com' } });
    const firstKey = `merge-${new ObjectId()}`;
    const secondKey = `merge-${new ObjectId()}`;
    const results = await Promise.allSettled([
      mergeAttendees(mergeInput([a, b], firstKey)),
      mergeAttendees(mergeInput([a, b], secondKey)),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const active = await db.collection('attendees').find({ status: { $ne: 'merged' } }).toArray();
    expect(active).toHaveLength(1);
    expect(await db.collection('attendeeIdentityChanges').countDocuments({ type: 'email-overlap-merge' })).toBe(1);
  });

  it('rolls back all reconciliation writes if the transaction fails after reference updates begin', async () => {
    const db = await getDb();
    const a = await seedAttendee('same@example.com', 'A');
    const b = await seedAttendee('different@example.com', 'B');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'same@example.com' } });
    const eventId = await seedEvent([a, b]);
    // Malformed legacy projection deliberately triggers a processing error after attendee/event writes in the transaction.
    await db.collection('enablementPlans').insertOne({ name: 'Malformed', eventIds: [], createdAt: new Date(), planAttendees: [{ attendeeId: a, name: 'A', email: '', eventIds: null, badges: [], score: 0, hybrid: false }] } as never);
    await expect(mergeAttendees(mergeInput([a, b]))).rejects.toThrow();
    const docs = await db.collection('attendees').find({ _id: { $in: [a, b] } }).toArray();
    expect(docs).toHaveLength(2);
    expect(docs.every(doc => doc.status !== 'merged')).toBe(true);
    expect((await db.collection('events').findOne({ _id: eventId }))!.eventAttendees).toHaveLength(2);
    expect(await db.collection('attendeeIdentityChanges').countDocuments()).toBe(0);
  });

  it('keeps failed transaction writes from leaving a partial merge', async () => {
    const db = await getDb();
    const a = await seedAttendee('same@example.com', 'A');
    const b = await seedAttendee('different@example.com', 'B');
    await db.collection('attendees').dropIndex('emails_1');
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'same@example.com' } });
    const client = db.client;
    const session = client.startSession();
    try {
      await expect(session.withTransaction(async () => {
        await db.collection('attendees').updateOne({ _id: a }, { $set: { emails: ['temporary@example.com'] } }, { session });
        throw new Error('simulated worker crash');
      })).rejects.toThrow('simulated worker crash');
    } finally {
      await session.endSession();
    }
    expect((await db.collection('attendees').findOne({ _id: a }))!.emails).toEqual(['same@example.com']);
    expect((await db.collection('attendees').findOne({ _id: b }))!.status).toBeUndefined();
  });
});
