// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { getDb } from '@/lib/db';
import { auth } from '@/auth';
import { UserRole } from '@/server/models/user';
import { buildReviewCases } from '@/lib/attendees/reviewCandidates';
import { decideAttendeeReview, listAttendeeReviews, previewAttendeeReview, currentReviewCases, DENIALS, REVIEWS } from '@/server/repositories/attendeeReviewRepository';
import { previewEmailOverlapMerge, mergeAttendees } from '@/server/repositories/attendeeIdentityRepository';
import { POST, GET } from '@/app/api/attendees/reviews/route';
import { AttendeeReviews } from '@/components/AttendeeReviews';
import { createMockRequest, createTestApiKey, authHeader } from './helpers';

const { refreshQueue } = vi.hoisted(() => ({ refreshQueue: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refreshQueue }) }));

let first: ObjectId, second: ObjectId, third: ObjectId, eventId: ObjectId;
const actor = 'synthetic-admin';
async function setup() {
  const db = await getDb();
  first = (await db.collection('attendees').insertOne({ name: 'Alex Rivera', emails: ['alex@first.example'], company: 'First', jobTitle: '', revision: 0 })).insertedId;
  second = (await db.collection('attendees').insertOne({ name: 'Alex Rivera', emails: ['alex@second.example'], company: 'Second', jobTitle: '', revision: 0 })).insertedId;
  third = (await db.collection('attendees').insertOne({ name: 'Alex Rivera', emails: ['alex@third.example'], company: 'Third', jobTitle: '', revision: 0 })).insertedId;
  eventId = (await db.collection('events').insertOne({ name: 'Synthetic Event', sessions: [], location: { virtual: false }, period: { date: '2026-01-01', fiscalYear: 'FY26' }, attendeeListSource: 'imported',
    report: { attendees: { total: 777, totalIsManual: true, totalBadges: 1, badgedAttendees: 0, badgesByAttendees: 0 } },
    eventAttendees: [{ attendeeId: first, engagement: 'meaningful' }],
    badgedUsers: [{ name: 'Alex Rivera', emails: ['alex@second.example'], badges: ['Badge'] }],
    badgeEmailConflicts: [{ name: 'Alex Rivera', emails: ['alex@second.example'], badges: ['Badge'], attendeeId: first.toHexString(), attendeeName: 'Alex Rivera', attendeeEmail: 'alex@first.example', confidence: 100, conflicts: [{ email: 'alex@second.example', ownedBy: second.toHexString() }] }],
  })).insertedId;
}
async function eventCase() { return (await listAttendeeReviews(1, eventId.toHexString())).rows[0]; }
async function preview(action: Parameters<typeof previewAttendeeReview>[2], ids: string[]) {
  const item = await eventCase();
  return previewAttendeeReview(item.key, item.fingerprint, action, ids, actor);
}
async function confirm(item: Awaited<ReturnType<typeof preview>>, key = 'synthetic-confirm') {
  return decideAttendeeReview({ id: item.id, revision: item.revision, inputDigest: item.inputDigest, actorId: actor, reason: 'Reviewed synthetic evidence', idempotencyKey: key });
}
beforeEach(async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  cleanup(); refreshQueue.mockClear(); vi.mocked(auth).mockResolvedValue(null as never); await setup(); });

describe('Global review evidence and decisions', () => {
  it('skips global profiles and decisions for a single event with no review observations', async () => {
    const db = await getDb();
    const emptyId = (await db.collection('events').insertOne({ name: 'No review evidence', eventAttendees: [], sessions: [] })).insertedId;
    const collection = db.collection.bind(db);
    const lookup = vi.spyOn(db, 'collection').mockImplementation((name, options) => {
      if (['attendees', REVIEWS, 'attendeeIdentities'].includes(name)) throw new Error(`Unexpected global lookup: ${name}`);
      return collection(name, options);
    });
    try {
      expect(await currentReviewCases(undefined, emptyId.toHexString())).toEqual([]);
      expect((await listAttendeeReviews(1, emptyId.toHexString(), 'duplicates')).total).toBe(0);
    } finally { lookup.mockRestore(); }
  });
  it('does not discover other events or global duplicate-profile groups from an individual event', async () => {
    const otherId = (await (await getDb()).collection('events').insertOne({ name: 'Unrelated event', sessions: [], unlinkedEarners: [{ name: 'Alex Rivera', emails: ['unrelated@example.test'], badges: ['Other badge'] }] })).insertedId;
    const scoped = await currentReviewCases(undefined, eventId.toHexString());
    expect(scoped.length).toBeGreaterThan(0);
    expect(scoped.every(item => item.eventId === eventId.toHexString())).toBe(true);
    expect(scoped.some(item => item.eventId === otherId.toHexString() || item.key.startsWith('profiles:'))).toBe(false);
  });
  it('discovers unresolved source histories with no invented event attendance', async () => {
    await (await getDb()).collection('attendeeIdentities').insertOne({ state: 'unresolved', observedName: 'Alex Rivera', observedEmail: 'source@unowned.example', provider: 'skills', sourceKey: 'synthetic-history' });
    const item = (await listAttendeeReviews()).rows.find(item => item.key.startsWith('source:'))!;
    expect(item).toBeTruthy();
    expect(item.eventId).toBeUndefined();
    expect(item.candidates).toHaveLength(3);
    expect(item.candidates.every(candidate => !candidate.onRoster)).toBe(true);
    await expect(previewAttendeeReview(item.key, item.fingerprint, 'off-roster', [], actor)).rejects.toThrow('event');
  });
  it('excludes one-profile badge matches from duplicate review without resolving or deleting evidence', async () => {
    const db = await getDb();
    await db.collection('attendees').deleteMany({ _id: { $in: [second, third] } });
    await db.collection('events').updateOne({ _id: eventId }, { $set: {
      badgeEmailConflicts: [], possibleMatches: [],
      unlinkedEarners: [{ name: 'Alex Rivera', emails: ['alex@first.example'], badges: ['Badge'] }],
    } });
    const before = await db.collection('events').findOne({ _id: eventId });
    const all = await listAttendeeReviews(1, eventId.toHexString());
    expect(all.rows).toHaveLength(1);
    expect(all.rows[0].candidates).toHaveLength(1);
    const duplicates = await listAttendeeReviews(1, eventId.toHexString(), 'duplicates');
    expect(duplicates.rows).toHaveLength(0);
    expect(duplicates.total).toBe(0);
    expect(await db.collection('events').findOne({ _id: eventId })).toEqual(before);
    expect(await db.collection(REVIEWS).countDocuments()).toBe(0);
    await db.collection('attendees').insertOne({ _id: second, name: 'Alex Rivera', emails: ['other@example.test'], revision: 0 });
    expect((await listAttendeeReviews(1, eventId.toHexString(), 'duplicates')).total).toBe(1);
  });
  it('keeps strong ownership conflicts visible with competing owners and common-name alternatives', async () => {
    const item = await eventCase();
    expect(item.kind).toBe('ownership-conflict');
    expect(item.candidates.map(candidate => candidate.id)).toEqual(expect.arrayContaining([first.toHexString(), second.toHexString(), third.toHexString()]));
    expect(item.candidates.find(candidate => candidate.id === second.toHexString())?.onRoster).toBe(false);
    expect(item.warnings.join(' ')).toContain('does not confirm');
  });
  it('has no implicit selection, validates action cardinality and refuses off-roster global owners as event targets', async () => {
    await expect(preview('same-person', [])).rejects.toThrow('at least two');
    await expect(preview('event-attribution', [second.toHexString()])).rejects.toThrow('roster');
    await expect(preview('off-roster', [first.toHexString()])).rejects.toThrow('does not select');
    await expect(preview('different-people', [second.toHexString()])).rejects.toThrow('already owns');
  });
  it('requires current evidence and cannot accept a stale preview after a profile edit', async () => {
    const item = await preview('same-person', [first.toHexString(), second.toHexString()]);
    await (await getDb()).collection('attendees').updateOne({ _id: first }, { $inc: { revision: 1 } });
    await expect(confirm(item)).rejects.toThrow('changed');
    expect(await (await getDb()).collection(REVIEWS).countDocuments({ status: 'decided' })).toBe(0);
  });
  it('consolidates only explicitly reviewed non-overlap profiles, preserves redirects/manual totals, and retries idempotently', async () => {
    await expect(previewEmailOverlapMerge([first, second])).rejects.toThrow('overlap');
    const item = await preview('same-person', [first.toHexString(), second.toHexString()]);
    expect(item.impact.aliases).toHaveLength(2);
    expect(item.impact.events).toBe(1);
    const result = await confirm(item);
    expect(result.projections).toBe('complete');
    expect(await confirm(item)).toEqual(result);
    const db = await getDb();
    const survivor = await db.collection('attendees').findOne({ _id: new ObjectId(result.canonicalId!) });
    expect(survivor!.emails).toEqual(['alex@first.example', 'alex@second.example']);
    expect(survivor!.emailAliases.every((alias: { method: string }) => alias.method === 'manual')).toBe(true);
    expect(await db.collection('attendees').countDocuments({ status: 'merged' })).toBe(1);
    expect((await db.collection('events').findOne({ _id: eventId }))!.report.attendees.total).toBe(777);
    expect((await db.collection('attendees').findOne({ _id: third }))!.status).toBeUndefined();
  });
  it('does not reopen a completed merge as one profile with two emails, but keeps new competing evidence', async () => {
    const db = await getDb();
    await db.collection('attendees').deleteOne({ _id: third });
    const item = await preview('same-person', [first.toHexString(), second.toHexString()]);
    await confirm(item, 'no-reappearing-merge');
    // Legacy conflict observations remain, now pointing at the single survivor.
    expect((await listAttendeeReviews(1, eventId.toHexString())).rows).toHaveLength(0);
    expect((await listAttendeeReviews(1, eventId.toHexString(), 'duplicates')).total).toBe(0);
    await db.collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.emails': ['alex@first.example', 'alex@second.example'] } });
    expect((await listAttendeeReviews(1, eventId.toHexString())).rows).toHaveLength(0);
    await db.collection('attendees').insertOne({ _id: third, name: 'Alex Rivera', emails: ['new@example.test'], revision: 0 });
    // A same-name suggestion alone must not reopen a reviewed merge.
    expect((await listAttendeeReviews(1, eventId.toHexString())).rows).toHaveLength(0);
    await db.collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.conflicts': [{ email: 'alex@second.example', ownedBy: first.toHexString() }, { email: 'new@example.test', ownedBy: third.toHexString() }] } });
    expect((await listAttendeeReviews(1, eventId.toHexString())).rows).toHaveLength(1);
    await db.collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.conflicts': [{ email: 'alex@second.example', ownedBy: first.toHexString() }] } });
    await db.collection('attendees').deleteOne({ _id: third });
    await db.collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.emails': ['new-source@example.test'] } });
    expect((await listAttendeeReviews(1, eventId.toHexString())).rows).toHaveLength(1);
  });
  it('honors a global merge in other event queues without dismissing new conflicts', async () => {
    const db = await getDb();
    await db.collection('attendees').deleteOne({ _id: third });
    const otherId = (await db.collection('events').insertOne({
      name: 'Other event', sessions: [], location: { virtual: false },
      eventAttendees: [{ attendeeId: second, engagement: 'meaningful' }],
      badgedUsers: [{ name: 'Alex Rivera', emails: ['alex@first.example', 'alex@second.example'], badges: ['Badge'] }],
      possibleMatches: [{ attendeeId: second.toHexString(), badgedUserName: 'Alex Rivera', badgedUserEmails: ['alex@first.example', 'alex@second.example'], badges: ['Badge'] }],
    })).insertedId;
    await confirm(await preview('same-person', [first.toHexString(), second.toHexString()]), 'cross-event-merge');
    // Weak same-name alternatives must not revive the globally reviewed pair.
    await db.collection('attendees').insertOne({ _id: third, name: 'Alex Rivera', emails: ['other@example.test'], revision: 0 });
    expect((await listAttendeeReviews(1, otherId.toHexString(), 'duplicates')).total).toBe(0);
    // The same source can appear in multiple legacy observation fields (and
    // multiple checkpoint deliveries). Weak suggestions must stay weak.
    await db.collection('events').updateOne({ _id: otherId }, { $set: {
      unlinkedEarners: [
        { name: 'Alex Rivera', emails: ['alex@first.example', 'alex@second.example'], badges: ['Badge'] },
        { name: 'Alex Rivera', emails: ['alex@first.example', 'alex@second.example'], badges: ['Other badge'] },
      ],
    } });
    expect((await listAttendeeReviews(1, otherId.toHexString(), 'duplicates')).total).toBe(0);
    await db.collection('events').updateOne({ _id: otherId }, { $set: { 'possibleMatches.0.attendeeId': third.toHexString() } });
    // Changing a legacy fuzzy target is not a new identity conflict.
    expect((await listAttendeeReviews(1, otherId.toHexString(), 'duplicates')).total).toBe(0);
    await db.collection('attendees').updateOne({ _id: third }, { $set: { emails: ['other@example.test', 'alex@second.example'] } });
    // A genuinely competing exact email owner must remain visible.
    expect((await listAttendeeReviews(1, otherId.toHexString(), 'duplicates')).total).toBe(1);
  });
  it('confirms a merge when a survivor-only plan projection is already correct', async () => {
    const db = await getDb();
    const plan = { name: 'Already correct plan', eventIds: [eventId], createdAt: new Date(), planAttendees: [{
      attendeeId: first, name: 'Alex Rivera', email: 'alex@first.example', eventIds: [eventId], badges: [], score: 2, hybrid: false,
    }] };
    const planId = (await db.collection('enablementPlans').insertOne(plan)).insertedId;
    const item = await preview('same-person', [first.toHexString(), second.toHexString()]);
    expect(item.impact.plans).toBe(1);
    const result = await confirm(item, 'survivor-only-plan');
    expect(result.projections).toBe('complete');
    expect(result.canonicalId).toBe(first.toHexString());
    expect(await db.collection('attendees').countDocuments({ status: 'merged' })).toBe(1);
    // Reconciliation itself is a no-op; the subsequent badge cascade adds earnings.
    expect((await db.collection('enablementPlans').findOne({ _id: planId }))!.planAttendees).toEqual([
      { ...plan.planAttendees[0], badges: ['Badge'], score: 5 },
    ]);
    expect(await confirm(item, 'survivor-only-plan')).toEqual(result);
  });
  it('refuses changed event impact outside the originating review scope', async () => {
    const db = await getDb();
    const other = (await db.collection('events').insertOne({ name: 'Other Event', sessions: [], eventAttendees: [{ attendeeId: second, engagement: 'meaningful' }] })).insertedId;
    const item = await preview('same-person', [first.toHexString(), second.toHexString()]);
    await db.collection('events').updateOne({ _id: other }, { $set: { badgeEarnerAssignments: [{ emails: ['other@example.com'], attendeeId: second.toHexString() }] } });
    await expect(confirm(item)).rejects.toThrow('impact changed');
    expect(await db.collection('attendees').countDocuments({ status: 'merged' })).toBe(0);
  });
  it('refuses a caller-invented reviewed bypass', async () => {
    await expect(mergeAttendees({ attendeeIds: [first.toHexString(), second.toHexString()], expectedRevisions: { [first.toHexString()]: 0, [second.toHexString()]: 0 }, idempotencyKey: 'fake-review', actorId: actor, reason: 'Fake', reviewId: new ObjectId().toHexString() })).rejects.toThrow('preview');
  });
  it('event-only attribution changes badges but never aliases or global ownership and keeps manual total pinned', async () => {
    const item = await preview('event-attribution', [first.toHexString()]);
    expect(item.explanation).toContain('No aliases');
    expect((await confirm(item)).projections).toBe('complete');
    const db = await getDb();
    expect((await db.collection('attendees').findOne({ _id: first }))!.emails).toEqual(['alex@first.example']);
    const event = await db.collection('events').findOne({ _id: eventId });
    expect(event!.badgeEarnerAssignments).toEqual([{ emails: ['alex@second.example'], attendeeId: first.toHexString() }]);
    expect(event!.report.attendees).toMatchObject({ total: 777, totalBadges: 1, badgedAttendees: 1, badgesByAttendees: 1 });
    expect(await db.collection(DENIALS).countDocuments()).toBe(0);
  });
  it('off-roster does not remove recorded participation, earned sources or create a global denial', async () => {
    const item = await preview('off-roster', []);
    await confirm(item);
    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: eventId });
    expect(event!.badgeEarnerAssignments[0].attendeeId).toBeNull();
    expect(event!.eventAttendees).toHaveLength(1);
    expect(event!.report.attendees.totalBadges).toBe(1);
    expect(event!.report.attendees.badgedAttendees).toBe(0);
    expect(await db.collection(DENIALS).countDocuments()).toBe(0);
  });
  it('global rejection is durable and blocks a later conflicting merge without changing event attribution', async () => {
    const item = await preview('different-people', [first.toHexString()]);
    await confirm(item);
    const db = await getDb();
    const denial = await db.collection(DENIALS).findOne({});
    expect(denial!.emails).toEqual(['alex@second.example']);
    expect((await db.collection('events').findOne({ _id: eventId }))!.badgeEarnerAssignments).toBeUndefined();
    expect((await previewEmailOverlapMerge([first, second], true)).blockers).toContain('A global different-people decision blocks this merge');
    await db.collection('events').updateOne({ _id: eventId }, { $inc: { attendeeIdentityRevision: 1 } });
    expect(await db.collection(DENIALS).countDocuments()).toBe(1);
  });
  it('rolls back conflicting concurrent decisions', async () => {
    const one = await preview('same-person', [first.toHexString(), second.toHexString()]);
    const two = await preview('same-person', [first.toHexString(), third.toHexString()]);
    const results = await Promise.allSettled([confirm(one, 'concurrent-first'), confirm(two, 'concurrent-second')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await (await getDb()).collection('attendeeIdentityChanges').countDocuments()).toBe(1);
  });
  it('marks the whole item not duplicate without candidate selection, domain writes or identity denials', async () => {
    const db = await getDb();
    const profilesBefore = await db.collection('attendees').find({}).toArray();
    const eventBefore = await db.collection('events').findOne({ _id: eventId });
    await expect(preview('not-duplicate', [first.toHexString()])).rejects.toThrow('does not select');
    const item = await preview('not-duplicate', []);
    expect(item.impact.events).toBe(0);
    await confirm(item);
    await confirm(item);
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(0);
    expect(await db.collection('attendees').find({}).toArray()).toEqual(profilesBefore);
    expect(await db.collection('events').findOne({ _id: eventId })).toEqual(eventBefore);
    expect(await db.collection(DENIALS).countDocuments()).toBe(0);
    await db.collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.name': 'Updated name' } });
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(1);
  });
  it('keeps dismissed identity comparisons hidden after unrelated event and profile revision changes', async () => {
    const db = await getDb();
    await confirm(await preview('not-duplicate', []), 'stable-dismissal-test');
    await db.collection('events').updateOne({ _id: eventId }, { $inc: { attendeeIdentityRevision: 1 }, $set: {
      'badgeEmailConflicts.0.badges': ['Badge', 'New badge'],
      eventAttendees: [{ attendeeId: first, engagement: 'premium' }, { attendeeId: third, engagement: 'meaningful' }],
    } });
    await db.collection('attendees').updateOne({ _id: first }, { $inc: { revision: 1 }, $set: { company: 'Metadata changed' } });
    expect((await listAttendeeReviews(1, eventId.toHexString(), 'duplicates')).total).toBe(0);
    expect((await listAttendeeReviews(1, undefined, 'duplicates')).rows.some(item => item.eventId === String(eventId))).toBe(false);
    // Truly changed identity evidence must still be reviewable.
    await db.collection('attendees').updateOne({ _id: first }, { $set: { emails: ['alex@first.example', 'new-alias@example.test'] } });
    expect((await listAttendeeReviews(1, eventId.toHexString(), 'duplicates')).total).toBe(1);
  });
  it('defers without mutating profiles/events and reopens changed evidence', async () => {
    const item = await preview('defer', []);
    await confirm(item);
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(0);
    await (await getDb()).collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.name': 'Alex R' } });
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(1);
  });
  it('scopes event discovery without changing case fingerprints or loading unrelated histories', async () => {
    const scoped = await listAttendeeReviews(1, eventId.toHexString());
    const global = await listAttendeeReviews();
    expect(scoped.rows[0].fingerprint).toBe(global.rows.find(item => item.key === scoped.rows[0].key)?.fingerprint);
    const db = await getDb();
    await db.collection('attendeeIdentities').insertMany(Array.from({ length: 5001 }, () => ({ state: 'unresolved' })));
    expect((await listAttendeeReviews(1, eventId.toHexString())).rows).toHaveLength(1);
    // Individual event tags must not build historical-source/global review queues.
    expect((await listAttendeeReviews(1, eventId.toHexString(), 'duplicates')).total).toBe(1);
  });
  it('requires complete normalized names or variants, not shared-token suggestions', () => {
    const ids = Array.from({ length: 5 }, () => new ObjectId());
    const profiles = [
      { _id: ids[0], name: 'Maria Jose Perez', emails: [], company: '', jobTitle: '' },
      { _id: ids[1], name: 'José Pérez Other', emails: [], company: '', jobTitle: '' },
      { _id: ids[2], name: 'Perez Stranger', emails: [], company: '', jobTitle: '' },
      { _id: ids[3], name: 'Different Primary', nameVariants: ['MARÍA José Pérez'], emails: [], company: '', jobTitle: '' },
      { _id: ids[4], name: 'Maria Jose Perez', emails: [], company: '', jobTitle: '', status: 'merged' as const },
    ];
    const event = { _id: eventId, name: 'Relevant event', unlinkedEarners: [{ name: 'María Jose Pérez', emails: ['unowned@example.test'], badges: ['Badge'] }] };
    const cases = buildReviewCases([event as unknown as import('@/server/models/event').IEvent], profiles, { includeProfileDuplicates: false });
    expect(cases[0].candidates.map(candidate => candidate.id).sort()).toEqual([ids[0], ids[3]].map(String).sort());
  });
  it.each([
    ['Carlos Rivera', 'Carlos Vasquez'],
    ['Rafael Degante Lopez', 'Rafael Hurtado Lopez'],
    ['Juan Ramon Robledo Aguilar', 'Juan Alberto Felix Aguilar'],
    ['Juan Ramon Robledo Aguilar', 'Juan Armando Aguilar Avila'],
  ])('rejects legacy fuzzy suggestions between %s and %s', (observed, unrelated) => {
    const owner = new ObjectId(), target = new ObjectId();
    const profiles = [
      { _id: owner, name: observed, emails: ['earner@example.test'], company: '', jobTitle: '' },
      { _id: target, name: unrelated, emails: ['roster@other.test'], company: '', jobTitle: '' },
    ];
    const event = { _id: eventId, name: 'Strict suggestions', eventAttendees: [{ attendeeId: target }],
      possibleMatches: [{ attendeeId: String(target), badgedUserName: observed, badgedUserEmails: ['earner@example.test'], badges: ['Badge'] }],
      badgeDuplicateReviewGroups: [{ attendeeId: String(target), earners: [{ name: observed, emails: ['earner@example.test'], badges: ['Badge'] }] }],
    };
    const cases = buildReviewCases([event as unknown as import('@/server/models/event').IEvent], profiles, { includeProfileDuplicates: false });
    expect(cases).toHaveLength(1);
    expect(cases[0].candidates.map(candidate => candidate.id)).toEqual([String(owner)]);
  });
  it('caps suggestions without dropping any explicit competing owner', async () => {
    const db = await getDb();
    const profiles = await db.collection('attendees').find({}).toArray();
    for (let index = 0; index < 20; index++) profiles.push({ _id: new ObjectId(), name: 'Alex Rivera', emails: [`other${index}@example.com`], company: '', revision: 0 });
    const events = await db.collection('events').find({}).toArray();
    const cases = buildReviewCases(events as never, profiles as never);
    const item = cases.find(item => item.eventId)!;
    expect(item.candidateLimitReached).toBe(true);
    expect(item.candidates.map(candidate => candidate.id)).toContain(second.toHexString());
    expect(cases.filter(item => item.kind === 'duplicate-profile').flatMap(item => item.candidates.map(candidate => candidate.id))).toEqual(expect.arrayContaining(profiles.map(profile => profile._id.toHexString())));
  });
});

describe('Review API and UI boundaries', () => {
  function post(body: object, headers?: Record<string, string>) { return POST(createMockRequest('/api/attendees/reviews', { method: 'POST', headers, body })); }
  function session(role: UserRole) { vi.mocked(auth).mockResolvedValue({ user: { id: actor, role } } as never); }
  it('denies anonymous reads/mutations', async () => {
    expect((await GET(createMockRequest('/api/attendees/reviews'))).status).toBe(401);
    expect((await post({ operation: 'analysis' })).status).toBe(401);
  });
  it('refuses bearer editor keys, viewers and editor global decisions', async () => {
    const apiKey = await createTestApiKey();
    expect((await post({ operation: 'analysis' }, authHeader(apiKey))).status).toBe(403);
    session(UserRole.Viewer);
    expect((await post({ operation: 'analysis' })).status).toBe(403);
    session(UserRole.Editor);
    const item = await eventCase();
    expect((await post({ operation: 'preview', key: item.key, fingerprint: item.fingerprint, action: 'same-person', selectedAttendeeIds: [first.toHexString(), second.toHexString()] })).status).toBe(403);
  });
  it('authorizes editor event preview but not global confirmation', async () => {
    session(UserRole.Editor);
    const item = await eventCase();
    expect((await post({ operation: 'preview', key: item.key, fingerprint: item.fingerprint, action: 'event-attribution', selectedAttendeeIds: [first.toHexString()] })).status).toBe(200);
    const global = await preview('same-person', [first.toHexString(), second.toHexString()]);
    expect((await post({ operation: 'confirm', id: global.id })).status).toBe(403);
  });
  it('fails AI closed and refuses cross-origin mutations', async () => {
    session(UserRole.Admin);
    expect((await post({ operation: 'analysis', requestKey: 'synthetic-smoke' })).status).toBe(503);
    expect((await post({ operation: 'analysis' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect(await (await getDb()).collection('attendeeIdentityChanges').countDocuments()).toBe(0);
  });
  it('uses one local modal for errors, closes with Escape and restores focus', async () => {
    const item = await eventCase();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'Synthetic modal failure' }), { status: 409 }));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      const trigger = screen.getByRole('button', { name: 'Not a duplicate' });
      trigger.focus(); fireEvent.click(trigger);
      const error = await screen.findByText('Synthetic modal failure');
      expect(error.closest('dialog')).toBeTruthy();
      expect(screen.queryByText('Updating remaining matches…')).toBeNull();
      expect(document.body.style.overflow).toBe('hidden');
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(document.body.style.overflow).not.toBe('hidden');
    } finally { fetchMock.mockRestore(); }
  });
  it('shows a pair directly with provenance and merges both without checkboxes', async () => {
    const original = await eventCase();
    const item = { ...original, candidates: original.candidates.filter(candidate => [String(first), String(second)].includes(candidate.id)) };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'Synthetic stop' }), { status: 409 }));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.queryByText('Badge record — profiles are listed below')).toBeNull();
      expect(screen.queryByText('Not on event attendee list')).toBeNull();
      expect(screen.getByText('Event attendee list', { exact: true })).toBeTruthy();
      expect(screen.getByText('Badge record', { exact: true })).toBeTruthy();
      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
      const button = screen.getByRole('button', { name: 'Same person' });
      expect((button as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(button);
      await screen.findByText('Synthetic stop');
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string).selectedAttendeeIds).toEqual(item.candidates.map(candidate => candidate.id));
    } finally { fetchMock.mockRestore(); }
  });
  it('does not label an off-roster name suggestion as a badge source', async () => {
    const original = await eventCase();
    const item = { ...original, candidates: original.candidates.filter(candidate => [String(first), String(third)].includes(candidate.id)) };
    render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
    expect(screen.queryByText('Badge record', { exact: true })).toBeNull();
    expect(screen.getByText('Attendee profile', { exact: true })).toBeTruthy();
  });
  it('does not preselect candidates or show confirmation without preview', async () => {
    const item = await eventCase();
    render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
    expect(screen.getAllByRole('checkbox').every(input => !(input as HTMLInputElement).checked)).toBe(true);
    expect(screen.queryByText('Confirm this decision')).toBeNull();
    expect(screen.queryByText(/Evidence is private|Suggestions never|Request advisory AI|Badge-link usage/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Same person' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Same person' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(true);
  });
  it('uses the simple same-person control to preview only explicitly selected profiles', async () => {
    const item = await eventCase();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'Synthetic preview response' }), { status: 409 }));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      fireEvent.click(screen.getAllByRole('checkbox')[0]);
      fireEvent.click(screen.getAllByRole('checkbox')[1]);
      fireEvent.click(screen.getByRole('button', { name: 'Same person' }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
      expect(body.operation).toBe('preview');
      expect(body.action).toBe('same-person');
      expect(body.selectedAttendeeIds).toEqual(item.candidates.slice(0, 2).map(c => c.id));
      const error = await screen.findByText('Synthetic preview response');
      expect(error.closest('dialog')).toBeTruthy();
      expect(error.closest('[role="alert"]')).toBeTruthy();
      fireEvent.click(screen.getAllByRole('button', { name: 'Reload matches' })[0]);
      expect(refreshQueue).toHaveBeenCalledTimes(1);
    } finally { fetchMock.mockRestore(); }
  });
  it.each(['preview', 'confirm'])('automatically reloads stale %s evidence without applying a changed decision or trapping retries', async stage => {
    const item = await eventCase();
    const dto = await preview('not-duplicate', []);
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    if (stage === 'confirm') fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(dto)));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'STALE', error: 'Review evidence changed; reload the queue' }), { status: 409 }));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Not a duplicate' }));
      await screen.findByText(/Reloading them now/);
      expect(refreshQueue).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: 'Retry update' })).toBeNull();
      expect(screen.getAllByRole('checkbox').every(input => !input.matches(':disabled'))).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(stage === 'confirm' ? 2 : 1);
      expect(screen.getByRole('article')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Reload matches' }));
      expect(refreshQueue).toHaveBeenCalledTimes(2);
    } finally { fetchMock.mockRestore(); }
  });
  it('automatically continues progressing repair batches with the identical confirmation', async () => {
    const item = await eventCase();
    const dto = await preview('same-person', item.candidates.slice(0, 2).map(candidate => candidate.id));
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(dto)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'failed', repairProgress: 5, remainingRepairs: 2 }), { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'complete' })));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      fireEvent.click(screen.getAllByRole('checkbox')[0]);
      fireEvent.click(screen.getAllByRole('checkbox')[1]);
      fireEvent.click(screen.getByRole('button', { name: 'Same person' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[2][1]!.body).toBe(fetchMock.mock.calls[1][1]!.body);
      expect(screen.queryByRole('button', { name: 'Retry update' })).toBeNull();
    } finally { fetchMock.mockRestore(); }
  });
  it('merges selected profiles on one click and retries the identical saved request after incomplete repair', async () => {
    const item = await eventCase();
    const response = await preview('same-person', item.candidates.slice(0, 2).map(c => c.id));
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(response), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'failed', error: 'Repair incomplete' }), { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'complete' }), { status: 200 }));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      fireEvent.click(screen.getAllByRole('checkbox')[0]);
      fireEvent.click(screen.getAllByRole('checkbox')[1]);
      fireEvent.click(screen.getByRole('button', { name: 'Same person' }));
      expect(screen.getByRole('dialog').textContent).toContain('Saving your decision…');
      await screen.findByText('Repair incomplete');
      expect(screen.queryByRole('region', { name: 'Decision impact preview' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Confirm this decision' })).toBeNull();
      expect(screen.getAllByRole('checkbox', { hidden: true }).every(input => input.matches(':disabled'))).toBe(true);
      const body = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
      expect(body.operation).toBe('confirm');
      expect(body.reason).toBe('User confirmed: Same person');
      fireEvent.click(screen.getByRole('button', { name: 'Retry update' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(refreshQueue).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[2][1]!.body).toBe(fetchMock.mock.calls[1][1]!.body);
      expect(screen.queryByRole('article')).toBeNull();
    } finally { fetchMock.mockRestore(); }
  });
  it('marks the current item not duplicate without selections or another confirmation', async () => {
    const item = await eventCase();
    const dto = await preview('not-duplicate', []);
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(dto), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'complete' }), { status: 200 }));
    try {
      render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
      expect(screen.queryByText('Compare with')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Different people' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Decide later' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Not a duplicate' }));
      await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
      expect(screen.queryByRole('article')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Confirm this decision' })).toBeNull();
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toMatchObject({ action: 'not-duplicate', selectedAttendeeIds: [], key: item.key });
      expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string).operation).toBe('confirm');
    } finally { fetchMock.mockRestore(); }
  });
  it('keeps other decisions enabled after dismissal without refreshing the global queue', async () => {
    const item = await eventCase();
    const dto = await preview('not-duplicate', []);
    const another = { ...item, key: 'other-case', fingerprint: 'other-fingerprint' };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(dto)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'complete' })));
    try {
      render(<AttendeeReviews rows={[item, another]} total={2} page={1} canEdit isAdmin />);
      fireEvent.click(screen.getAllByRole('button', { name: 'Not a duplicate' })[0]);
      await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
      expect(refreshQueue).not.toHaveBeenCalled();
      expect((screen.getByRole('button', { name: 'Not a duplicate' }) as HTMLButtonElement).disabled).toBe(false);
      expect(screen.getAllByRole('checkbox').every(input => !input.matches(':disabled'))).toBe(true);
    } finally { fetchMock.mockRestore(); }
  });
  it('uses refreshed totals without double subtraction and displays changed evidence for a saved key', async () => {
    const item = await eventCase();
    const dto = await preview('not-duplicate', []);
    const another = { ...item, key: 'another-item', fingerprint: 'another-fingerprint', name: 'Another person' };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(dto), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ projections: 'complete' }), { status: 200 }));
    try {
      const view = render(<AttendeeReviews rows={[item]} total={2} page={1} canEdit isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Not a duplicate' }));
      await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
      view.rerender(<AttendeeReviews rows={[another]} total={1} page={1} canEdit isAdmin />);
      expect(screen.getByText(/^1 matches to review/)).toBeTruthy();
      const changed = { ...item, fingerprint: 'changed-evidence' };
      view.rerender(<AttendeeReviews rows={[changed, another]} total={2} page={1} canEdit isAdmin />);
      expect(screen.getAllByRole('article')).toHaveLength(2);
      expect(screen.getByText(/^2 matches to review/)).toBeTruthy();
    } finally { fetchMock.mockRestore(); }
  });
  it('hides global controls for editors and all decisions for viewers', async () => {
    const item = await eventCase();
    const view = render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin={false} />);
    expect(screen.queryByRole('button', { name: 'Same person' })).toBeNull();
    expect(screen.queryByText('Badge assignment only')).toBeNull();
    expect(screen.queryByText('Assign badges to selected attendee')).toBeNull();
    expect(screen.getByRole('button', { name: 'Not a duplicate' })).toBeTruthy();
    view.rerender(<AttendeeReviews rows={[item]} total={1} page={1} canEdit={false} isAdmin={false} />);
    expect(screen.queryByText('Assign badges to selected attendee')).toBeNull();
  });
});
