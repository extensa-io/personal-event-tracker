import { describe, expect, it, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { renderToStaticMarkup } from 'react-dom/server';
import { getDb } from '@/lib/db';
import { getEarnedBadgeSources } from '@/server/repositories/skillsRepository';
import { ingestEventHistory, getCanonicalEventComparison, getCanonicalScopeComparison, getCanonicalAttendeeHistory, getCanonicalPlanComparison, getCanonicalStatsComparison } from '@/server/repositories/attendeeHistoryRepository';
import { previewSourceIdentity, confirmSourceIdentity } from '@/lib/attendees/sourceIdentityReview';
import { eventHistoryDigest } from '@/lib/attendees/projections';
import { mergeAttendees, compensateAttendeeMerge, previewEmailOverlapMerge } from '@/server/repositories/attendeeIdentityRepository';
import { AttendeeProfile } from '@/components/AttendeeProfile';
import type { IEarnedBadgeSource } from '@/server/models/attendeeHistory';
import type { IEvent } from '@/server/models/event';

const link = (slug = 'course-a') => `/learn/course/${slug}/assessment`;
const source = (id: string, email = 'person@example.com', templateId: string | null = 'template-a', slug = 'course-a'): IEarnedBadgeSource => ({
  sourceId: id, provider: 'skills', accountId: id, templateId, name: 'Sam Lee', email,
  badgeName: 'Same display name', coursePath: link(slug), earnedAt: null, passed: true,
});
async function person(emails = ['person@example.com']) {
  const db = await getDb();
  return (await db.collection('attendees').insertOne({ name: 'Sam Lee', emails, company: '', jobTitle: '', revision: 0 })).insertedId;
}
async function event(ids: ObjectId[], options: { virtual?: boolean; source?: string; manual?: number; slugs?: string[]; zoom?: boolean } = {}) {
  const db = await getDb();
  const id = new ObjectId();
  const doc = { _id: id, name: `Generic fixture ${id}`, location: { virtual: !!options.virtual, city: 'Montreal', region: 'Americas', country: 'Canada' },
    period: { date: '2026-11-01', fiscalYear: 'FY27', quarter: 'Q3' },
    attendeeListSource: options.source ?? 'imported', eventAttendees: ids.map(attendeeId => ({ attendeeId, engagement: 'low' })),
    sessions: (options.slugs ?? ['course-a']).map((slug, i) => ({ _id: new ObjectId(), presenter: { name: i ? 'Presenter B' : 'Presenter A' }, badges: [{ name: 'Same display name', link: link(slug), totalEarned: 0 }] })),
    ...(options.zoom ? { zoomStats: { importedAt: '2026-11-01' } } : {}),
    report: { attendees: { total: options.manual ?? ids.length, ...(options.manual !== undefined ? { totalIsManual: true } : {}), badgedAttendees: 0, totalBadges: 0, badgesByAttendees: 0 } },
  };
  await db.collection('events').insertOne(doc);
  return id;
}
async function ingest(id: ObjectId, sources: IEarnedBadgeSource[]) {
  const db = await getDb();
  const doc = await db.collection<IEvent>('events').findOne({ _id: id });
  await ingestEventHistory(id, sources, eventHistoryDigest(doc!));
}

beforeEach(async () => {
  const db = await getDb();
  await db.collection('attendeeIdentities').createIndex({ sourceKey: 1 }, { unique: true });
  await db.collection('badgeDeliveries').createIndex({ sourceKey: 1 }, { unique: true });
  await db.collection('attendeeParticipations').createIndex({ eventId: 1, attendeeId: 1 }, { unique: true });
  await db.collection('attendeeAchievements').createIndex({ attendeeId: 1, definitionKey: 1 }, { unique: true });
});

describe('earned-only canonical source histories', () => {
  it('reviews an unresolved source without transferring aliases or attendance and preserves earned-only provenance', async () => {
    const p = await person();
    const id = await event([]);
    const earned = source('reviewed-award', 'unowned@example.com');
    await ingest(id, [earned]);
    const db = await getDb();
    const identity = await db.collection('attendeeIdentities').findOne({});
    const preview = await previewSourceIdentity(identity!._id.toHexString(), 'confirmed-person', p.toHexString(), 'admin');
    await confirmSourceIdentity(preview.id, 'admin', 'Reviewed independent source evidence');
    await confirmSourceIdentity(preview.id, 'admin', 'Reviewed independent source evidence');
    await ingest(id, [earned]);
    expect((await getCanonicalEventComparison(id))!.metrics).toMatchObject({ uniqueEarners: 1, totalBadges: 1, badgedAttendees: 0, uniqueParticipants: 0 });
    expect((await db.collection('attendees').findOne({ _id: p }))!.emails).toEqual(['person@example.com']);
    expect((await db.collection('attendeeIdentities').findOne({}))!.state).toBe('reviewed');
    await expect(previewSourceIdentity(identity!._id.toHexString(), 'shared-mailbox', null, 'admin')).rejects.toThrow('Historical owner');
  });
  it.each(['shared-mailbox', 'reassigned-mailbox', 'insufficient-evidence'] as const)('quarantines %s from later current-alias ownership inference', async action => {
    const p = await person();
    const id = await event([]);
    const earned = source('quarantined-award', 'mailbox@example.com');
    await ingest(id, [earned]);
    const db = await getDb();
    const identity = await db.collection('attendeeIdentities').findOne({});
    const preview = await previewSourceIdentity(identity!._id.toHexString(), action, null, 'admin');
    await confirmSourceIdentity(preview.id, 'admin', 'Mailbox is not reliable person evidence');
    await db.collection('attendees').updateOne({ _id: p }, { $set: { emails: ['person@example.com', 'mailbox@example.com'] } });
    await ingest(id, [earned]);
    expect((await db.collection('attendeeIdentities').findOne({}))!.attendeeId).toBeNull();
    expect(await db.collection('attendeeAchievements').countDocuments()).toBe(0);
    expect((await getCanonicalEventComparison(id))!.metrics.uniqueParticipants).toBe(0);
    await expect(ingest(id, [{ ...earned, name: 'Changed source' }])).rejects.toThrow('Reviewed source observation changed');
  });
  it('refuses stale source preview and missing human reason', async () => {
    const p = await person(); const id = await event([]); await ingest(id, [source('stale-source', 'unowned@example.com')]);
    const db = await getDb(); const identity = await db.collection('attendeeIdentities').findOne({});
    const preview = await previewSourceIdentity(identity!._id.toHexString(), 'confirmed-person', p.toHexString(), 'admin');
    await expect(confirmSourceIdentity(preview.id, 'admin', '')).rejects.toThrow('reason');
    await db.collection('attendees').updateOne({ _id: p }, { $inc: { revision: 1 } });
    await expect(confirmSourceIdentity(preview.id, 'admin', 'Reviewed')).rejects.toThrow('changed');
  });
  it('reads only passed records, preserves same-name accounts, correct template IDs and unknown timestamps', async () => {
    const db = await getDb();
    await db.collection('deliveries').insertMany([
      { deliveryId: 'a', firstName: 'Sam', lastName: 'Lee', email: ' ONE@EXAMPLE.COM ', passed: true, assessmentUrl: link(), badge: 'Badge', details: { exam_id: 'not-a-template', meta: { tiUserId: 'acct-a', badgeTemplateId: 'template-a' } }, completedAt: new Date('2026-01-01') },
      { deliveryId: 'b', firstName: 'Sam', lastName: 'Lee', email: 'two@example.com', passed: true, assessmentUrl: link(), badge: 'Badge', details: { meta: { tiUserId: 'acct-b' } } },
      { deliveryId: 'failed', email: 'failed@example.com', passed: false, assessmentUrl: link(), details: { meta: { badgeTemplateId: 'template-a' } } },
      { deliveryId: 'progress', email: 'progress@example.com', assessmentUrl: link() },
    ]);
    const rows = await getEarnedBadgeSources([link(), link()], db);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ templateId: 'template-a', email: 'one@example.com', accountId: 'acct-a', earnedAt: new Date('2026-01-01') });
    expect(rows[1]).toMatchObject({ templateId: null, accountId: 'acct-b', earnedAt: null });
  });

  it('deduplicates aliases, repeated awards and roster rows without mutating legacy/manual metrics', async () => {
    const p = await person(['person@example.com', 'alias@example.com']);
    const id = await event([p, p], { manual: 777 });
    const records = [source('a'), source('b', 'alias@example.com'), source('a')];
    await ingest(id, records);
    await ingest(id, records);
    const projection = await getCanonicalEventComparison(id);
    expect(projection!.state).toBe('ready');
    expect(projection!.metrics).toMatchObject({ attendanceOccurrences: 777, uniqueParticipants: 1, uniqueEarners: 1, totalBadges: 1, badgedAttendees: 1, badgesByAttendees: 1 });
    const db = await getDb();
    expect(await db.collection('badgeDeliveries').countDocuments()).toBe(2);
    expect(await db.collection('attendeeAchievements').countDocuments()).toBe(1);
    expect(await db.collection('attendeeParticipations').countDocuments()).toBe(1);
    expect((await db.collection('events').findOne({ _id: id }))!.report.attendees).toMatchObject({ total: 777, totalIsManual: true, totalBadges: 0 });
    const history = await getCanonicalAttendeeHistory(p);
    expect(history.achievements).toHaveLength(1);
    expect(history.achievements[0].earnedAt).toBeNull();
  });

  it('keeps distinct template definitions with identical labels and same-name people separate', async () => {
    const a = await person(['one@example.com']);
    const b = await person(['two@example.com']);
    const id = await event([a, b], { slugs: ['course-a', 'course-b'] });
    await ingest(id, [source('a', 'one@example.com'), source('b', 'two@example.com'), source('c', 'one@example.com', 'template-b', 'course-b')]);
    const p = await getCanonicalEventComparison(id);
    expect(p!.metrics).toMatchObject({ uniqueEarners: 2, totalBadges: 3, badgedAttendees: 2, badgesByAttendees: 3 });
    expect((await getCanonicalAttendeeHistory(a)).achievements).toHaveLength(2);
  });

  it('does not infer attendance from earned badges, unknown rosters or badge-derived records', async () => {
    const a = await person();
    const outside = await person(['outside@example.com']);
    const id = await event([a], { source: 'unknown' });
    await ingest(id, [source('a'), source('b', 'outside@example.com')]);
    const p = await getCanonicalEventComparison(id);
    expect(p!.metrics).toMatchObject({ uniqueParticipants: 0, uniqueEarners: 2, badgedAttendees: 0, badgesByAttendees: 0 });
    expect((await getCanonicalAttendeeHistory(outside)).participationCount).toBe(0);
    const derived = await event([a], { source: 'badge-derived' });
    await ingest(derived, [source('a')]);
    expect((await getCanonicalEventComparison(derived))!.metrics.uniqueParticipants).toBe(0);
  });

  it('preserves event-local assignment and not-on-roster decisions without transferring global achievements', async () => {
    const a = await person();
    const b = await person(['other@example.com']);
    const id = await event([b]);
    const db = await getDb();
    await db.collection('events').updateOne({ _id: id }, { $set: { badgeEarnerAssignments: [{ emails: ['person@example.com'], attendeeId: b.toHexString() }] } });
    await ingest(id, [source('a')]);
    expect((await getCanonicalEventComparison(id))!.metrics.badgedAttendees).toBe(1);
    expect((await getCanonicalAttendeeHistory(a)).achievements).toHaveLength(1);
    expect((await getCanonicalAttendeeHistory(b)).achievements).toHaveLength(0);
    await db.collection('events').updateOne({ _id: id }, { $set: { badgeEarnerAssignments: [{ emails: ['person@example.com'], attendeeId: null }] } });
    await ingest(id, [source('a')]);
    expect((await getCanonicalEventComparison(id))!.metrics).toMatchObject({ badgedAttendees: 0, totalBadges: 1 });
  });

  it('quarantines missing/conflicting definitions, excludes failed records and flags ownership conflicts', async () => {
    const a = await person();
    await person(); // historical collision; no automatic merge in this backfill
    const id = await event([a]);
    await ingest(id, [source('missing', 'person@example.com', null), { ...source('failed'), passed: false } as unknown as IEarnedBadgeSource]);
    const p = await getCanonicalEventComparison(id);
    expect(p!.state).toBe('issues');
    expect(p!.issues.map(i => i.code)).toEqual(expect.arrayContaining(['missing-template-id', 'email-ownership-conflict']));
    expect(p!.metrics.totalBadges).toBe(0);
    const db = await getDb();
    expect(await db.collection('badgeDeliveries').countDocuments()).toBe(1);
    expect(await db.collection('attendeeAchievements').countDocuments()).toBe(0);
    const other = await event([a]);
    await ingest(other, [source('x'), source('y', 'person@example.com', 'different-template')]);
    expect((await getCanonicalEventComparison(other))!.issues.map(i => i.code)).toContain('conflicting-course-template');
  });

  it('reports unresolved accounts/staff separately and satisfies one-distinct-badge equality', async () => {
    const a = await person();
    const b = await person(['another@example.com']);
    const id = await event([a, b]);
    await ingest(id, [source('a'), source('b', 'another@example.com'), source('unresolved', 'unknown@example.com'), source('staff', 'staff@mongodb.com')]);
    const p = await getCanonicalEventComparison(id);
    expect(p!.metrics).toMatchObject({ uniqueEarners: 3, totalBadges: 3, unresolvedIdentities: 1, badgedAttendees: 2, badgesByAttendees: 2 });
    expect(p!.metrics.badgedAttendees).toBe(p!.metrics.badgesByAttendees);
  });

  it('deduplicates cross-event unique counts while preserving occurrences and presenter badge scope', async () => {
    const a = await person();
    const first = await event([a], { virtual: true, zoom: true, slugs: ['course-a', 'course-b'] });
    const second = await event([a]);
    await ingest(first, [source('b', 'person@example.com', 'template-b', 'course-b')]);
    await ingest(second, [source('a')]);
    const scope = await getCanonicalScopeComparison([first, second]);
    expect(scope.metrics).toMatchObject({ attendanceOccurrences: 2, uniqueParticipants: 1, uniqueEarners: 1, totalBadges: 2, badgesByAttendees: 2 });
    const presenter = await getCanonicalEventComparison(first, 'Presenter A');
    expect(presenter!.metrics).toMatchObject({ attendanceOccurrences: 1, uniqueParticipants: 1, totalBadges: 0 });
    expect((await getCanonicalEventComparison(first, 'Presenter B'))!.metrics.totalBadges).toBe(1);
    const db = await getDb();
    const planId = (await db.collection('enablementPlans').insertOne({ name: 'Generic plan', eventIds: [first, second] })).insertedId;
    expect((await getCanonicalPlanComparison(planId))!.metrics).toMatchObject({ attendanceOccurrences: 2, uniqueParticipants: 1 });
    const stats = await getCanonicalStatsComparison('FY27', 'Q3');
    expect(stats.metrics.uniqueParticipants).toBe(1);
    expect(stats.labels.attendanceOccurrences).toBe('Attendance occurrences');
    expect((await getCanonicalStatsComparison('FY27', 'Q3', 'Presenter B')).metrics.totalBadges).toBe(1);
    expect((await getCanonicalStatsComparison('FY99')).metrics.uniqueParticipants).toBe(0);
  });

  it('retains removed roster evidence but stops counting old attendance, and marks stale/missing projections', async () => {
    const a = await person();
    const id = await event([a]);
    expect((await getCanonicalEventComparison(id))!.state).toBe('missing');
    await ingest(id, [source('a')]);
    const db = await getDb();
    await db.collection('events').updateOne({ _id: id }, { $set: { eventAttendees: [] } });
    expect((await getCanonicalEventComparison(id))!.state).toBe('stale');
    await ingest(id, [source('a')]);
    expect((await getCanonicalAttendeeHistory(a)).participationCount).toBe(0);
    expect((await db.collection('attendeeParticipations').findOne({ eventId: id }))!.evidence).toHaveLength(1);
    expect((await getCanonicalEventComparison(id))!.compatibility.eventAttendees).toEqual([]);
  });

  it('rejects stale/source-mutated inputs atomically and refuses source ownership reassignment', async () => {
    const a = await person();
    const id = await event([a]);
    await expect(ingestEventHistory(id, [source('a')], 'old-digest')).rejects.toThrow('Stale');
    await ingest(id, [source('a')]);
    const db = await getDb();
    const before = await db.collection('attendeeProjectionStates').findOne({ _id: id });
    await expect(ingest(id, [{ ...source('a'), badgeName: 'Mutated' }])).rejects.toThrow('source key changed');
    expect(await db.collection('attendeeProjectionStates').findOne({ _id: id })).toEqual(before);
    const b = await person(['other@example.com']);
    await db.collection('attendees').updateOne({ _id: a }, { $set: { emails: [] } });
    await db.collection('attendees').updateOne({ _id: b }, { $set: { emails: ['person@example.com'] } });
    await expect(ingest(id, [source('a')])).rejects.toThrow('Historical source ownership changed');
  });

  it('resolves merged histories without losing provenance and blocks compensation after new history writes', async () => {
    const db = await getDb();
    const a = await person(['one@example.com']);
    const b = await person(['two@example.com']);
    const id = await event([a, b]);
    await ingest(id, [source('a', 'one@example.com'), source('b', 'two@example.com')]);
    await db.collection('attendees').updateOne({ _id: b }, { $addToSet: { emails: 'one@example.com' } });
    const preview = await previewEmailOverlapMerge([a, b]);
    expect(preview.affectedHistoryRecords).toBeGreaterThan(0);
    const input = { attendeeIds: [a.toHexString(), b.toHexString()], expectedRevisions: preview.revisionById, idempotencyKey: 'history-merge', actorId: 'admin:test', reason: 'fixture' };
    const canonical = await mergeAttendees(input);
    expect((await getCanonicalAttendeeHistory(b)).canonicalId).toBe(canonical.toHexString());
    expect((await getCanonicalAttendeeHistory(b)).achievements).toHaveLength(1);
    expect((await getCanonicalEventComparison(id))!.state).toBe('stale');
    await compensateAttendeeMerge('history-merge', 'admin:test', 'fixture', 'undo-history');
    expect((await getCanonicalAttendeeHistory(b)).canonicalId).toBe(b.toHexString());
    const preview2 = await previewEmailOverlapMerge([a, b]);
    await mergeAttendees({ ...input, expectedRevisions: preview2.revisionById, idempotencyKey: 'history-merge-2' });
    await ingest(id, [source('a', 'one@example.com'), source('b', 'two@example.com'), source('new', 'one@example.com')]);
    await expect(compensateAttendeeMerge('history-merge-2', 'admin:test', 'fixture', 'undo-history-2')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('serializes competing fixture backfills, preserves stable source uniqueness and retries safely', async () => {
    const a = await person();
    const id = await event([a]);
    await Promise.all([ingest(id, [source('a')]), ingest(id, [source('a')])]);
    const db = await getDb();
    expect(await db.collection('badgeDeliveries').countDocuments()).toBe(1);
    expect(await db.collection('attendeeAchievements').countDocuments()).toBe(1);
    expect((await getCanonicalEventComparison(id))!.metrics.totalBadges).toBe(1);
  });

  it('does not let rejected or contradictory event decisions silently confirm attribution', async () => {
    const a = await person();
    const id = await event([a]);
    const db = await getDb();
    await db.collection('events').updateOne({ _id: id }, { $set: { rejectedMatches: [{ attendeeId: a.toHexString(), earnerEmail: 'person@example.com' }] } });
    await ingest(id, [source('a')]);
    expect((await getCanonicalEventComparison(id))!.metrics.badgedAttendees).toBe(0);
    await db.collection('events').updateOne({ _id: id }, { $set: { badgeEarnerAssignments: [
      { emails: ['person@example.com'], attendeeId: a.toHexString() }, { emails: ['person@example.com'], attendeeId: null },
    ] } });
    await ingest(id, [source('a')]);
    const projection = await getCanonicalEventComparison(id);
    expect(projection!.issues.map(issue => issue.code)).toContain('contradictory-event-assignment');
    expect(projection!.metrics.badgedAttendees).toBe(0);
  });

  it('rejects out-of-scope deliveries atomically and does not infer dates from event dates', async () => {
    const a = await person();
    const id = await event([a]);
    await expect(ingest(id, [source('outside', 'person@example.com', 'template-z', 'other-course')])).rejects.toThrow('outside event course scope');
    const db = await getDb();
    expect(await db.collection('badgeDeliveries').countDocuments()).toBe(0);
    expect(await db.collection('attendeeParticipations').countDocuments()).toBe(0);
    await ingest(id, [source('a')]);
    expect((await getCanonicalAttendeeHistory(a)).achievements[0].earnedAt).toBeNull();
  });

  it('keeps migration diagnostics out of profiles while retaining useful history and merge notice', () => {
    const html = renderToStaticMarkup(<AttendeeProfile attendee={{ name: 'Sam', emails: [], company: '', jobTitle: '' }} history={[]} mergedFrom="old" />);
    expect(html).toContain('Event and badge history');
    expect(html).toContain('This profile was merged');
    expect(html.replace(/<[^>]*>/g, '')).not.toContain('shadow');
    expect(html).not.toContain('backfill');
    expect(html).not.toContain('skills:template');
  });
});
