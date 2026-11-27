// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { getDb } from '@/lib/db';
import { auth } from '@/auth';
import { UserRole } from '@/server/models/user';
import { buildReviewCases } from '@/lib/attendees/reviewCandidates';
import { decideAttendeeReview, listAttendeeReviews, previewAttendeeReview, DENIALS, REVIEWS } from '@/server/repositories/attendeeReviewRepository';
import { previewEmailOverlapMerge, mergeAttendees } from '@/server/repositories/attendeeIdentityRepository';
import { POST, GET } from '@/app/api/attendees/reviews/route';
import { AttendeeReviews } from '@/components/AttendeeReviews';
import { createMockRequest, createTestApiKey, authHeader } from './helpers';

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
beforeEach(async () => { cleanup(); vi.mocked(auth).mockResolvedValue(null as never); await setup(); });

describe('Global review evidence and decisions', () => {
  it('discovers unresolved source histories with no invented event attendance', async () => {
    await (await getDb()).collection('attendeeIdentities').insertOne({ state: 'unresolved', observedName: 'Alex Rivera', observedEmail: 'source@unowned.example', provider: 'skills', sourceKey: 'synthetic-history' });
    const item = (await listAttendeeReviews()).rows.find(item => item.key.startsWith('source:'))!;
    expect(item).toBeTruthy();
    expect(item.eventId).toBeUndefined();
    expect(item.candidates).toHaveLength(3);
    expect(item.candidates.every(candidate => !candidate.onRoster)).toBe(true);
    await expect(previewAttendeeReview(item.key, item.fingerprint, 'off-roster', [], actor)).rejects.toThrow('event');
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
  it('defers without mutating profiles/events and reopens changed evidence', async () => {
    const item = await preview('defer', []);
    await confirm(item);
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(0);
    await (await getDb()).collection('events').updateOne({ _id: eventId }, { $set: { 'badgeEmailConflicts.0.name': 'Alex R' } });
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(1);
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
  it('does not preselect candidates or show confirmation without preview', async () => {
    const item = await eventCase();
    render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin />);
    expect(screen.getAllByRole('checkbox').every(input => !(input as HTMLInputElement).checked)).toBe(true);
    expect(screen.queryByText('Confirm this decision')).toBeNull();
    expect(screen.getByText(/AI is disabled by default/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(true);
  });
  it('hides global controls for editors and all decisions for viewers', async () => {
    const item = await eventCase();
    const view = render(<AttendeeReviews rows={[item]} total={1} page={1} canEdit isAdmin={false} />);
    expect(screen.queryByText('Preview Global same person')).toBeNull();
    expect(screen.getByText('Preview Event-only badge attribution')).toBeTruthy();
    view.rerender(<AttendeeReviews rows={[item]} total={1} page={1} canEdit={false} isAdmin={false} />);
    expect(screen.queryByText('Preview Event-only badge attribution')).toBeNull();
  });
});
