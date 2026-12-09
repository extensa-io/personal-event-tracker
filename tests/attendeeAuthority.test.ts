import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { canonicalizeEvents, canonicalScopeAttendees, readCanonicalScope, requireCanonicalReady } from '@/lib/attendees/authority';
import { eventHistoryDigest } from '@/lib/attendees/projections';
import { ingestEventHistory } from '@/server/repositories/attendeeHistoryRepository';
import { findEventById, deleteEvent } from '@/server/repositories/eventRepository';
import { getCanonicalPlanView } from '@/lib/plans';
import { searchAttendeeDirectory, getAttendeeProfile } from '@/server/repositories/attendeeDirectoryRepository';
import { parseAttendeeSearch } from '@/lib/attendeeSearch';
import { applyPresenterFilter, aggregateAttendees, aggregateBadges, computeScopeStats, publicQuoteName } from '@/lib/report-scope';
import { createReport, updateReport } from '@/server/repositories/reportRepository';
import { auditCanonicalInvariants } from '@/lib/attendees/invariantAudit';
import { captureReportSnapshot } from '@/lib/reportSnapshot';
import { scopedEventsFromSnapshot, buildPromptContext } from '@/lib/report-scope';
import { previewSourceIdentity, confirmSourceIdentity } from '@/lib/attendees/sourceIdentityReview';
import { getEventStats } from '@/lib/stats';
import { send } from '@vercel/queue';
import { enqueueProcessingJob, getProcessingJob, processProcessingMessage } from '@/lib/attendees/processingJobs';
import { currentReviewCases, listAttendeeReviews, previewAttendeeReview, decideAttendeeReview } from '@/server/repositories/attendeeReviewRepository';
import { createPlan, deletePlan, addEventToPlan, removeEventFromPlan } from '@/lib/actions/plans';
import { syncEventBadges } from '@/lib/badgeSync';
import { getEarnedBadgeSources } from '@/server/repositories/skillsRepository';
import { auth } from '@/auth';
import { NextRequest } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { UserRole } from '@/server/models/user';
import { POST as importAttendees } from '@/app/api/events/[id]/import-attendees/route';
import { GET as fullPlanReport } from '@/app/api/plans/[id]/report/full/route';
import { createEvent as createEventAction, updateEvent as updateEventAction, deleteEvent as deleteEventAction } from '@/lib/actions/events';
import type { IEvent } from '@/server/models/event';

vi.mock('@vercel/queue', () => ({ send: vi.fn(async () => ({ messageId: 'synthetic' })) }));
vi.mock('@/lib/skillsDb', () => ({ getSkillsDb: async () => getDb() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
import type { IEarnedBadgeSource } from '@/server/models/attendeeHistory';

const original = process.env.ATTENDEE_CANONICAL_AUTHORITY;
afterEach(() => { if (original === undefined) delete process.env.ATTENDEE_CANONICAL_AUTHORITY; else process.env.ATTENDEE_CANONICAL_AUTHORITY = original; });

async function fixture() {
  const db = await getDb();
  const p = (await db.collection('attendees').insertOne({ name: 'Sam Lee', emails: ['one@example.com', 'alias@example.com'], company: 'Example', jobTitle: '' })).insertedId;
  const outside = (await db.collection('attendees').insertOne({ name: 'Sam Lee', emails: ['outside@example.com'] })).insertedId;
  const event = { _id: new ObjectId(), name: 'Generic event', status: 'Completed', period: { date: '2026-01-01', fiscalYear: 'FY27', quarter: 'Q1' },
    location: { virtual: false, city: 'Montreal', country: 'Canada', region: 'Americas' }, attendeeListSource: 'imported',
    eventAttendees: [{ attendeeId: p, engagement: 'low' }, { attendeeId: p, engagement: 'low' }],
    sessions: ['a', 'b'].map(slug => ({ _id: new ObjectId(), presenter: { name: slug }, badges: [{ link: `/learn/course/${slug}/assessment`, name: 'Same label', totalEarned: 50 }] })),
    report: { attendees: { total: 777, totalIsManual: true, badgedAttendees: 0, totalBadges: 0, badgesByAttendees: 0 } } } as unknown as IEvent;
  await db.collection<IEvent>('events').insertOne(event);
  const source = (id: string, email: string, template = 'a'): IEarnedBadgeSource => ({ sourceId: id, email, provider: 'skills', passed: true, name: 'Sam Lee', accountId: id, templateId: template, coursePath: `/learn/course/${template}/assessment`, badgeName: 'Same label', earnedAt: null });
  const sources = [source('1', 'one@example.com'), source('2', 'alias@example.com'), source('3', 'outside@example.com'), source('4', 'one@example.com', 'b')];
  return { db, p, outside, event, sources };
}

describe('canonical authority rollout safeguards', () => {
  it('defaults off and refuses missing, stale and issue checkpoints without changing stored metrics', async () => {
    const f = await fixture();
    delete process.env.ATTENDEE_CANONICAL_AUTHORITY;
    expect((await canonicalizeEvents([f.event]))[0]).toEqual(f.event);
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    await expect(canonicalizeEvents([f.event])).rejects.toThrow('unavailable');
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    expect((await findEventById(String(f.event._id)))!.report.attendees).toMatchObject({ total: 777, totalBadges: 3, badgedAttendees: 1, badgesByAttendees: 2 });
    expect((await f.db.collection<IEvent>('events').findOne({ _id: f.event._id }))!.report.attendees.totalBadges).toBe(0);
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { attendeeListSource: 'unknown' } });
    await expect(canonicalizeEvents([f.event])).rejects.toThrow('unavailable');
    const current = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(current!));
    await f.db.collection('attendeeProjectionStates').updateOne({ _id: f.event._id }, { $set: { issues: [{ sourceId: '1', code: 'unresolved-event-decision' }] } });
    await expect(canonicalizeEvents([f.event])).rejects.toThrow('unavailable');
  });

  it('deduplicates people/templates across consumers, retains same-name identities and presenter scope', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const scoped = await applyPresenterFilter([f.event as IEvent & { _id: ObjectId }], 'a');
    expect(scoped[0].report.attendees).toMatchObject({ total: 777, totalBadges: 2, badgesByAttendees: 1 });
    const attendees = await aggregateAttendees(scoped);
    expect(attendees).toHaveLength(1); expect(attendees[0].badges).toHaveLength(1);
    expect(computeScopeStats(scoped, attendees).totalBadges).toBe(2);
    const badges = await aggregateBadges(scoped, attendees, 'a');
    expect(badges).toHaveLength(1); expect(badges[0]).toMatchObject({ totalEarned: 2, badgedAttendees: 1 });
    expect((await canonicalScopeAttendees([f.event._id!]))[0].badges).toEqual(['Same label', 'Same label']);
    const directory = await searchAttendeeDirectory(parseAttendeeSearch(''), 1);
    expect(directory.rows.find(r => r.id === String(f.p))).toMatchObject({ badgeCount: 2, participationCount: 1 });
    expect(directory.rows.find(r => r.id === String(f.outside))).toMatchObject({ badgeCount: 1, participationCount: 0 });
    expect((await getAttendeeProfile(String(f.outside)))!.history[0].participation).toBe('not-on-roster');
    expect((await aggregateBadges(await applyPresenterFilter([f.event as IEvent & { _id: ObjectId }], undefined), [], undefined))).toHaveLength(2);
  });

  it('atomically materializes checkpoint and compatibility output, refuses quarantine with full rollback', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event), undefined, {});
    const scope = await readCanonicalScope({ _id: f.event._id });
    requireCanonicalReady(scope.projections);
    expect(scope.events[0].report.attendees).toMatchObject({ total: 777, totalBadges: 3, badgesByAttendees: 2 });
    const before = await f.db.collection('attendeeProjectionStates').findOne({ _id: f.event._id });
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { badgeEmailConflicts: [{ emails: ['one@example.com'] }] } });
    const current = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await expect(ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(current!), undefined, {})).rejects.toThrow('blocked');
    expect(await f.db.collection('attendeeProjectionStates').findOne({ _id: f.event._id })).toEqual(before);
  });

  it('never replaces historical no-source badges with zero', async () => {
    const f = await fixture();
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { 'report.attendees.totalBadges': 38 } });
    const current = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await ingestEventHistory(f.event._id!, [], eventHistoryDigest(current!));
    const scope = await readCanonicalScope({ _id: f.event._id });
    expect(() => requireCanonicalReady(scope.projections)).toThrow('unavailable');
  });

  it('audits retained sources without private output and keeps checkpoint-only attribution issues in review', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    const load = async () => auditCanonicalInvariants({
      plans: await f.db.collection<import('@/server/models/enablementPlan').IEnablementPlan>('enablementPlans').find().toArray(),
      attendees: await f.db.collection<import('@/server/models/attendee').IAttendee>('attendees').find().toArray(),
      events: await f.db.collection<IEvent>('events').find().toArray(),
      identities: await f.db.collection<import('@/server/models/attendeeHistory').IAttendeeIdentity>('attendeeIdentities').find().toArray(),
      deliveries: await f.db.collection<import('@/server/models/attendeeHistory').IBadgeDelivery>('badgeDeliveries').find().toArray(),
      participations: await f.db.collection<import('@/server/models/attendeeHistory').IAttendeeParticipation>('attendeeParticipations').find().toArray(),
      achievements: await f.db.collection<import('@/server/models/attendeeHistory').IAttendeeAchievement>('attendeeAchievements').find().toArray(),
      checkpoints: await f.db.collection<import('@/server/models/attendeeHistory').IAttendeeProjectionState>('attendeeProjectionStates').find().toArray(),
    });
    expect((await load()).passed).toBe(true);
    await f.db.collection('attendeeProjectionStates').updateOne({ _id: f.event._id }, { $set: { 'earned.0.attributedAttendeeId': null, issues: [{ sourceId: '1', code: 'unresolved-event-decision' }] } });
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    expect((await currentReviewCases()).some(c => c.eventId === String(f.event._id) && c.emails.includes('one@example.com'))).toBe(true);
    const audit = await load();
    expect(audit.retainedIssues).toEqual({ 'unresolved-event-decision': 1 });
    expect(audit.passed).toBe(false); expect(JSON.stringify(audit)).not.toContain('@');
  });

  it('refreshes through the shared orchestrator and rejects conflicting provider source IDs', async () => {
    const f = await fixture();
    await f.db.collection('deliveries').insertMany(f.sources.map(s => ({ deliveryId: s.sourceId, email: s.email, firstName: 'Sam', lastName: 'Lee', passed: true, assessmentUrl: s.coursePath, badge: s.badgeName, details: { meta: { tiUserId: s.accountId, badgeTemplateId: s.templateId } } })));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    expect(await syncEventBadges(String(f.event._id), { strict: true })).toMatchObject({ totalBadges: 3, badgedAttendees: 1, badgesByAttendees: 2, badgedUsersCount: 2 });
    const persisted = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    expect(persisted!.badgedUsers).toHaveLength(2);
    expect(persisted!.badgedUsers!.find(u => u.emails.includes('one@example.com'))!.emails).toContain('alias@example.com');
    await syncEventBadges(String(f.event._id), { strict: true });
    expect((await readCanonicalScope({ _id: f.event._id })).projections[0].state).toBe('ready');
    await f.db.collection('deliveries').insertOne({ deliveryId: '1', email: 'different@example.com', passed: true, assessmentUrl: '/learn/course/a/assessment', badge: 'Changed' });
    await expect(getEarnedBadgeSources(['/learn/course/a/assessment'], f.db)).rejects.toThrow('Conflicting');
  });

  it('deduplicates repeated event badges in scope while retaining manual attendance occurrences', async () => {
    const f = await fixture();
    const second = { ...f.event, _id: new ObjectId(), name: 'Second event', eventAttendees: [{ attendeeId: f.p, engagement: 'low' as const }] };
    await f.db.collection<IEvent>('events').insertOne(second);
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    await ingestEventHistory(second._id!, f.sources, eventHistoryDigest(second));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const scope = await readCanonicalScope({ _id: { $in: [f.event._id!, second._id!] } });
    expect(scope.metrics).toMatchObject({ totalBadges: 3, badgedAttendees: 1, uniqueParticipants: 1, attendanceOccurrences: 1554 });
    expect(computeScopeStats(await applyPresenterFilter([f.event as IEvent & { _id: ObjectId }, second as IEvent & { _id: ObjectId }], undefined), await canonicalScopeAttendees([f.event._id!, second._id!])).totalBadges).toBe(3);
    await expect(readCanonicalScope({ _id: { $in: [f.event._id!, new ObjectId()] } })).rejects.toThrow('unavailable');
  });

  it('keeps captured aggregates, badge rows, profiles and quotes coherent after concurrent event edits', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const snapshot = await readCanonicalScope({ _id: f.event._id }, 'a');
    const events = scopedEventsFromSnapshot(snapshot);
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { eventAttendees: [], name: 'New metadata' } });
    await f.db.collection('attendees').updateOne({ _id: f.p }, { $set: { name: 'New profile name' } });
    const attendees = await aggregateAttendees(events);
    expect(attendees[0].name).toBe('Sam Lee');
    expect(attendees[0].badges).toHaveLength(1);
    expect(computeScopeStats(events, attendees)).toMatchObject({ uniqueAttendees: 1, badgedUnique: 1, totalBadges: 2 });
    const badges = await aggregateBadges(events, attendees, 'a');
    expect(badges[0].byEvent[0].eventName).toBe('Generic event');
    expect(badges[0]).toMatchObject({ totalEarned: 2, badgedAttendees: 1 });
    await expect(applyPresenterFilter([f.event as IEvent & { _id: ObjectId }], 'a')).rejects.toThrow('unavailable');
  });

  it('reads profile fields and redirected identity from the same snapshot as history', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const authority = await import('@/lib/attendees/authority');
    const originalRead = authority.readCanonicalScope;
    const read = vi.spyOn(authority, 'readCanonicalScope').mockImplementationOnce(async (...args) => {
      // Simulate a profile edit after initial existence lookup but before the
      // history snapshot. The returned profile must match that captured state.
      await f.db.collection('attendees').updateOne({ _id: f.p }, { $set: { name: 'Updated profile', company: 'Updated company' } });
      return originalRead(...args);
    });
    try {
      const profile = await getAttendeeProfile(String(f.p));
      expect(profile!.attendee.name).toBe('Updated profile');
      expect(profile!.attendee.company).toBe('Updated company');
      expect(profile!.history[0]).toMatchObject({ participation: 'confirmed', badgeUsage: true });
    } finally { read.mockRestore(); }
  });
  it('captures publication/custom-plan scopes and presenter stats from one reviewed scope', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    const planId = (await f.db.collection('enablementPlans').insertOne({ name: 'Plan', eventIds: [f.event._id] })).insertedId;
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const scope = { type: 'custom' as const, planIds: [planId], eventIds: [f.event._id!] };
    const publication = await captureReportSnapshot({ scope, presenter: 'a' });
    expect(publication!.stats).toMatchObject({ totalBadges: 2, uniqueAttendees: 1, sessionCount: 1 });
    expect(publication!.badges[0]).toMatchObject({ totalEarned: 2, badgedAttendees: 1 });
    const context = await buildPromptContext(scope, undefined, 'a');
    expect(context.events[0].planName).toBe('Plan');
    const view = await getCanonicalPlanView(String(planId));
    expect(view.metrics.totalBadges).toBe(3);
    expect(view.plan.planAttendees).toHaveLength(1);
    expect(view.events[0].report.attendees.totalBadges).toBe(3);
    expect(JSON.stringify(context)).not.toContain('canonicalSnapshot');
    expect(JSON.stringify(context)).not.toContain('one@example.com');
    const stats = await getEventStats('FY27', 'Q1');
    expect(stats.attendees.handsOn).toBe(0);
    expect(stats.attendees).toMatchObject({ total: 777, totalBadges: 3, badgedAttendees: 1 });
    expect(stats.enablementPlanCount).toBe(1);
    expect(stats.presenterStats.find(p => p.name === 'a')).toMatchObject({ totalBadges: 2, badgedAttendees: 1 });
    expect(stats.presenterStats.find(p => p.name === 'b')).toMatchObject({ totalBadges: 1, badgedAttendees: 1 });
    await expect(captureReportSnapshot({ scope: { ...scope, planIds: [new ObjectId()] } })).rejects.toThrow('unavailable');
  });

  it('invalidates checkpoints on source decisions without changing aliases and restores freshness only after ingestion', async () => {
    const f = await fixture();
    const unknown = { ...f.sources[0], sourceId: 'unresolved-policy', email: 'unowned@example.com', accountId: 'unowned' };
    await ingestEventHistory(f.event._id!, [unknown], eventHistoryDigest(f.event));
    const identity = await f.db.collection('attendeeIdentities').findOne({ sourceKey: 'skills:delivery:unresolved-policy' });
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    expect((await readCanonicalScope({ _id: f.event._id })).projections[0].state).toBe('ready');
    const preview = await previewSourceIdentity(String(identity!._id), 'confirmed-person', String(f.p), 'fixture-admin');
    await confirmSourceIdentity(preview.id, 'fixture-admin', 'Reviewed independent source evidence');
    await expect(canonicalizeEvents([f.event])).rejects.toThrow('unavailable');
    expect((await f.db.collection('attendees').findOne({ _id: f.p }))!.emails).toEqual(['one@example.com', 'alias@example.com']);
    const current = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await ingestEventHistory(f.event._id!, [unknown], eventHistoryDigest(current!));
    const fresh = await readCanonicalScope({ _id: f.event._id });
    expect(fresh.projections[0].state).toBe('ready');
    expect(fresh.metrics).toMatchObject({ uniqueEarners: 1, badgedAttendees: 1, totalBadges: 1 });
    expect((await f.db.collection('attendeeProjectionStates').findOne({ _id: f.event._id }))!.sourceDecisionDigest).toBe(fresh.sourceDecisionDigest);
  });

  it('runs deterministic guest reimport through canonical refresh and preserves pinned totals/provenance', async () => {
    const f = await fixture();
    await f.db.collection('deliveries').insertMany(f.sources.map(s => ({ deliveryId: s.sourceId, email: s.email, firstName: 'Sam', lastName: 'Lee', passed: true, assessmentUrl: s.coursePath, badge: s.badgeName, details: { meta: { tiUserId: s.accountId, badgeTemplateId: s.templateId } } })));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    vi.mocked(auth).mockResolvedValue({ user: { id: 'editor', role: UserRole.Editor } } as never);
    const request = () => new NextRequest(`http://localhost/api/events/${f.event._id}/import-attendees`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      csvContent: 'Name,Email,Checked In\nSam Lee,one@example.com,TRUE\nSam Lee,alias@example.com,TRUE\nNo Show,noshow@example.com,FALSE',
      mapping: { valid: true, reason: '', nameCol: 0, firstNameCol: null, lastNameCol: null, emailCol: 1, companyCol: null, jobTitleCol: null, attendanceCol: 2, attendedValues: ['TRUE'], hasAttendanceSignal: true },
    }) });
    const params = { params: Promise.resolve({ id: String(f.event._id) }) };
    expect((await importAttendees(request(), params)).status).toBe(200);
    expect((await importAttendees(request(), params)).status).toBe(200);
    const scope = await readCanonicalScope({ _id: f.event._id });
    expect(scope.projections[0].state).toBe('ready');
    expect(scope.metrics).toMatchObject({ attendanceOccurrences: 777, uniqueParticipants: 1, badgedAttendees: 1, totalBadges: 3 });
    expect(scope.events[0].eventAttendees).toHaveLength(1);
    expect(await f.db.collection('attendees').countDocuments({ emails: 'noshow@example.com' })).toBe(0);
    await f.db.collection('deliveries').deleteOne({ deliveryId: '2' });
    await expect(syncEventBadges(String(f.event._id), { strict: true })).rejects.toThrow('disappeared');
    expect((await f.db.collection<IEvent>('events').findOne({ _id: f.event._id }))!.report.attendees.totalBadges).toBe(3);
  });

  it('repairs globally merged off-roster histories and plan cascades from retained evidence, with durable idempotent scope', async () => {
    const f = await fixture();
    const second = { ...f.event, _id: new ObjectId(), name: 'Off-roster history', eventAttendees: [] };
    await f.db.collection<IEvent>('events').insertOne(second);
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    await ingestEventHistory(second._id!, f.sources, eventHistoryDigest(second));
    const planId = (await f.db.collection('enablementPlans').insertOne({ name: 'Two events', eventIds: [f.event._id, second._id] })).insertedId;
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const item = (await listAttendeeReviews()).rows.find(c => c.kind === 'duplicate-profile')!;
    const preview = await previewAttendeeReview(item.key, item.fingerprint, 'same-person', [String(f.p), String(f.outside)], 'fixture-admin');
    const input = { id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, reason: 'Reviewed synthetic same-person evidence', idempotencyKey: 'canonical-merge-repair', actorId: 'fixture-admin' };
    const plansModule = await import('@/lib/plans');
    const cascade = vi.spyOn(plansModule, 'recalculatePlanAttendees');
    const result = await decideAttendeeReview(input);
    expect(result.projections).toBe('complete');
    expect(cascade).toHaveBeenCalledExactlyOnceWith(String(planId));
    cascade.mockRestore();
    const scope = await readCanonicalScope({ _id: { $in: [f.event._id!, second._id!] } });
    expect(scope.projections.every(p => p.state === 'ready')).toBe(true);
    expect(scope.metrics).toMatchObject({ uniqueEarners: 1, uniqueParticipants: 1, totalBadges: 2 });
    expect(scope.projections.find(p => p.eventId === String(second._id))!.metrics.uniqueParticipants).toBe(0);
    expect((await f.db.collection('enablementPlans').findOne({ _id: planId }))!.planAttendees).toHaveLength(1);
    // Check the actual consumer boundaries after repair, not only checkpoints.
    const directory = await searchAttendeeDirectory(parseAttendeeSearch(''), 1);
    expect(directory.rows).toHaveLength(1);
    expect(directory.rows[0]).toMatchObject({ id: result.canonicalId, badgeCount: 2, participationCount: 1 });
    const mergedProfile = await getAttendeeProfile(String(f.outside));
    expect(String(mergedProfile!.attendee._id)).toBe(result.canonicalId);
    expect(mergedProfile!.attendee.emails).toEqual(expect.arrayContaining(['one@example.com', 'alias@example.com', 'outside@example.com']));
    expect(mergedProfile!.history).toHaveLength(2);
    expect(mergedProfile!.history.find(h => h.eventId === String(second._id))!.participation).toBe('not-on-roster');
    const plan = await getCanonicalPlanView(String(planId));
    expect(plan.plan.planAttendees).toHaveLength(1);
    const stats = await getEventStats('FY27');
    expect(stats.attendees).toMatchObject({ total: 1554, totalBadges: 2, badgedAttendees: 1 });
    expect(stats.canonical!.uniqueParticipants).toBe(1);
    const publication = await captureReportSnapshot({ scope: { type: 'period', fiscalYear: 'FY27' } });
    expect(publication!.stats).toMatchObject({ totalBadges: 2, uniqueAttendees: 1 });
    expect(publication!.badges).toHaveLength(2);
    const record = await f.db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(preview.id) });
    expect(record!.projectionEventIds.sort()).toEqual([String(f.event._id), String(second._id)].sort());
    expect(record!.pendingProjectionEventIds).toEqual([]);
    const checkpoint = await f.db.collection('attendeeProjectionStates').findOne({ _id: second._id });
    expect(await decideAttendeeReview(input)).toEqual(result);
    expect(await f.db.collection('attendeeProjectionStates').findOne({ _id: second._id })).toEqual(checkpoint);
  });

  it('retries a failed plan without rebuilding completed event history', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    const planId = (await f.db.collection('enablementPlans').insertOne({ name: 'Retry plan', eventIds: [f.event._id] })).insertedId;
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const item = (await listAttendeeReviews()).rows.find(row => row.kind === 'duplicate-profile')!;
    const preview = await previewAttendeeReview(item.key, item.fingerprint, 'same-person', [String(f.p), String(f.outside)], 'fixture-admin');
    const input = { id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, actorId: 'fixture-admin', reason: 'Reviewed plan retry', idempotencyKey: 'plan-only-retry-test' };
    const plansModule = await import('@/lib/plans');
    const failure = vi.spyOn(plansModule, 'recalculatePlanAttendees').mockRejectedValueOnce(new Error('Synthetic plan failure'));
    try {
      expect((await decideAttendeeReview(input)).projections).toBe('failed');
      const record = await f.db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(preview.id) });
      expect(record!.pendingProjectionEventIds).toEqual([]);
      expect(record!.pendingProjectionPlanIds).toEqual([String(planId)]);
      const checkpoint = await f.db.collection('attendeeProjectionStates').findOne({ _id: f.event._id });
      expect((await decideAttendeeReview(input)).projections).toBe('complete');
      expect(await f.db.collection('attendeeProjectionStates').findOne({ _id: f.event._id })).toEqual(checkpoint);
      expect(failure).toHaveBeenCalledTimes(2);
    } finally { failure.mockRestore(); }
  });
  it('keeps 100 unrelated scoped checkpoints unchanged while merging a dependent pair', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    const unrelatedPerson = new ObjectId();
    await f.db.collection('attendees').insertOne({ _id: unrelatedPerson, name: 'Unrelated Person', emails: ['unrelated@example.test'], company: '', jobTitle: '' });
    const unrelated = { ...f.event, _id: new ObjectId(), eventAttendees: [{ attendeeId: unrelatedPerson, engagement: 'meaningful' as const }], report: { ...f.event.report, attendees: { ...f.event.report.attendees, totalBadges: 0 } } };
    await f.db.collection<IEvent>('events').insertOne(unrelated);
    await ingestEventHistory(unrelated._id!, [], eventHistoryDigest(unrelated));
    const template = await f.db.collection('attendeeProjectionStates').findOne({ _id: unrelated._id });
    const ids = Array.from({ length: 99 }, () => new ObjectId());
    await f.db.collection('events').insertMany(ids.map(_id => ({ ...unrelated, _id })));
    await f.db.collection('attendeeProjectionStates').insertMany(ids.map(_id => ({ ...template, _id })));
    const before = await f.db.collection('attendeeProjectionStates').find({ _id: { $ne: f.event._id } }).sort({ _id: 1 }).toArray();
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const item = (await listAttendeeReviews()).rows.find(row => row.kind === 'duplicate-profile')!;
    const preview = await previewAttendeeReview(item.key, item.fingerprint, 'same-person', [String(f.p), String(f.outside)], 'fixture-admin');
    const result = await decideAttendeeReview({ id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, actorId: 'fixture-admin', reason: 'Reviewed dependency test', idempotencyKey: 'scoped-100-event-merge' });
    expect(result.projections).toBe('complete');
    const record = await f.db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(preview.id) });
    expect(record!.projectionEventIds).toEqual([String(f.event._id)]);
    expect(await f.db.collection('attendeeProjectionStates').find({ _id: { $ne: f.event._id } }).sort({ _id: 1 }).toArray()).toEqual(before);
    expect((await readCanonicalScope({})).projections.every(row => row.state === 'ready')).toBe(true);
  });
  it('keeps legacy global fingerprints fail-closed until retained-evidence rebuilding', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    const { identityDigest } = await import('@/lib/attendees/projections');
    const people = await f.db.collection<import('@/server/models/attendee').IAttendee>('attendees').find().toArray();
    await f.db.collection('attendeeProjectionStates').updateOne({ _id: f.event._id }, { $unset: { identityDependencies: '' }, $set: { identityDigest: identityDigest(people) } });
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    expect((await readCanonicalScope({})).projections[0].state).toBe('ready');
    await f.db.collection('attendees').insertOne({ name: 'Unrelated new person', emails: ['new@example.test'], company: '', jobTitle: '' });
    expect((await readCanonicalScope({})).projections[0].state).toBe('stale');
    const event = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(event!));
    const checkpoint = await f.db.collection('attendeeProjectionStates').findOne({ _id: f.event._id });
    expect(checkpoint!.identityDependencies.version).toBe(1);
    expect((await readCanonicalScope({})).projections[0].state).toBe('ready');
  });
  it('invalidates unresolved alias dependencies when a new owner appears, not unrelated metadata', async () => {
    const f = await fixture();
    const source = { ...f.sources[0], sourceId: 'unowned-dependency', email: 'unowned@example.test', accountId: 'unowned-dependency' };
    await ingestEventHistory(f.event._id!, [source], eventHistoryDigest(f.event));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    await f.db.collection('attendees').updateOne({ _id: f.outside }, { $set: { company: 'Metadata edit', name: 'Unrelated name' } });
    expect((await readCanonicalScope({})).projections[0].state).toBe('ready');
    await f.db.collection('attendees').insertOne({ name: 'New Owner', emails: ['unowned@example.test'], company: '', jobTitle: '' });
    expect((await readCanonicalScope({})).projections[0].state).toBe('stale');
  });
  it('checkpoints bounded multi-event merge repair instead of claiming background completion', async () => {
    const f = await fixture();
    const ids = [f.event._id!];
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    for (let i = 0; i < 5; i++) {
      const event = { ...f.event, _id: new ObjectId(), name: `History ${i}`, eventAttendees: [] };
      await f.db.collection<IEvent>('events').insertOne(event);
      await ingestEventHistory(event._id!, f.sources, eventHistoryDigest(event)); ids.push(event._id!);
    }
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const item = (await listAttendeeReviews()).rows.find(c => c.kind === 'duplicate-profile')!;
    const preview = await previewAttendeeReview(item.key, item.fingerprint, 'same-person', [String(f.p), String(f.outside)], 'fixture-admin');
    const input = { id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, reason: 'Reviewed synthetic identities', idempotencyKey: 'bounded-merge-repair', actorId: 'fixture-admin' };
    expect((await decideAttendeeReview(input)).projections).toBe('failed');
    const partial = await f.db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(preview.id) });
    expect(partial!.pendingProjectionEventIds).toHaveLength(1);
    expect((await decideAttendeeReview(input)).projections).toBe('complete');
    expect((await readCanonicalScope({ _id: { $in: ids } })).projections.every(p => p.state === 'ready')).toBe(true);
  });

  it('resolves retained checkpoint-only event attribution without provider access or global alias transfer', async () => {
    const f = await fixture();
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { badgeEmailConflicts: [{ name: 'Sam Lee', emails: ['outside@example.com'], badges: ['Same label'], attendeeId: String(f.p), conflicts: [{ email: 'outside@example.com', ownedBy: String(f.outside) }] }] } });
    const event = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(event!));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const item = (await listAttendeeReviews(1, String(f.event._id))).rows.find(c => c.emails.includes('outside@example.com'))!;
    const preview = await previewAttendeeReview(item.key, item.fingerprint, 'event-attribution', [String(f.p)], 'fixture-editor');
    const result = await decideAttendeeReview({ id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, reason: 'Reviewed event attribution only', idempotencyKey: 'canonical-event-repair', actorId: 'fixture-editor' });
    expect(result.projections).toBe('complete');
    const scope = await readCanonicalScope({ _id: f.event._id });
    expect(scope.metrics).toMatchObject({ totalBadges: 3, uniqueEarners: 2, badgedAttendees: 1, badgesByAttendees: 2 });
    expect(scope.projections[0].state).toBe('ready');
    expect((await f.db.collection('attendees').findOne({ _id: f.p }))!.emails).toEqual(['one@example.com', 'alias@example.com']);
    expect(await f.db.collection('deliveries').countDocuments()).toBe(0); // No provider read required.
  });

  it('keeps a saved decision pending when retained evidence is missing and repairs the same confirmation after recovery', async () => {
    const f = await fixture();
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { unlinkedEarners: [{ name: 'Sam Lee', emails: ['outside@example.com'], badges: ['Same label'] }] } });
    const event = await f.db.collection<IEvent>('events').findOne({ _id: f.event._id });
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(event!));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const item = (await listAttendeeReviews(1, String(f.event._id))).rows.find(c => c.emails.includes('outside@example.com'))!;
    const preview = await previewAttendeeReview(item.key, item.fingerprint, 'off-roster', [], 'fixture-editor');
    const input = { id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, reason: 'Reviewed not on this roster', idempotencyKey: 'canonical-pending-repair', actorId: 'fixture-editor' };
    const delivery = await f.db.collection('badgeDeliveries').findOne({ 'source.email': 'outside@example.com' });
    await f.db.collection('badgeDeliveries').deleteOne({ _id: delivery!._id });
    expect((await decideAttendeeReview(input)).projections).toBe('failed');
    const saved = await f.db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(preview.id) });
    expect(saved!.status).toBe('decided');
    expect(saved!.pendingProjectionEventIds).toEqual([String(f.event._id)]);
    await f.db.collection('badgeDeliveries').insertOne(delivery!);
    expect((await decideAttendeeReview(input)).projections).toBe('complete');
    expect((await f.db.collection('attendeeIdentityReviews').findOne({ _id: saved!._id }))!.pendingProjectionEventIds).toEqual([]);
    expect((await readCanonicalScope({ _id: f.event._id })).projections[0].state).toBe('ready');
  });

  it('runs the durable worker default canonical sync and keeps quarantine failures truthful', async () => {
    const f = await fixture();
    await f.db.collection('deliveries').insertMany(f.sources.map(s => ({ deliveryId: s.sourceId, email: s.email, firstName: 'Sam', lastName: 'Lee', passed: true, assessmentUrl: s.coursePath, badge: s.badgeName, details: { meta: { tiUserId: s.accountId, badgeTemplateId: s.templateId } } })));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const previousFlag = process.env.ATTENDEE_REFRESH_JOBS_ENABLED;
    process.env.ATTENDEE_REFRESH_JOBS_ENABLED = 'true';
    try {
      const job = await enqueueProcessingJob({ requestKey: 'canonical-worker-success', eventIds: [String(f.event._id)] }, 'fixture-editor');
      expect(send).toHaveBeenCalled();
      await processProcessingMessage({ version: 1, jobId: job.id, generation: 0, cursor: 0 });
      expect((await getProcessingJob(job.id))!.items[0]).toMatchObject({ state: 'complete', result: { totalBadges: 3, badgesByAttendees: 2 } });
      await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { badgeEmailConflicts: [{ name: 'Sam Lee', emails: ['outside@example.com'], badges: ['Same label'], attendeeId: String(f.p), conflicts: [{ email: 'outside@example.com', ownedBy: String(f.outside) }] }] } });
      const blocked = await enqueueProcessingJob({ requestKey: 'canonical-worker-quarantine', eventIds: [String(f.event._id)] }, 'fixture-editor');
      const message = { version: 1, jobId: blocked.id, generation: 0, cursor: 0 };
      await expect(processProcessingMessage(message)).rejects.toThrow('bounded');
      await expect(processProcessingMessage(message)).rejects.toThrow('bounded');
      await processProcessingMessage(message);
      const outcome = (await getProcessingJob(blocked.id))!;
      expect(outcome.state).toBe('failed'); expect(outcome.items[0].attempts).toBe(3);
      expect(JSON.stringify(outcome)).not.toContain('outside@example.com');
      expect((await f.db.collection<IEvent>('events').findOne({ _id: f.event._id }))!.report.attendees.totalBadges).toBe(3);
    } finally { if (previousFlag === undefined) delete process.env.ATTENDEE_REFRESH_JOBS_ENABLED; else process.env.ATTENDEE_REFRESH_JOBS_ENABLED = previousFlag; }
  });

  it('authorizes all plan actions before source or membership writes', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(createPlan('Plan', [String(new ObjectId())])).rejects.toThrow('Forbidden');
    await expect(deletePlan(String(new ObjectId()))).rejects.toThrow('Forbidden');
    await expect(addEventToPlan(String(new ObjectId()), String(new ObjectId()))).rejects.toThrow('Forbidden');
    await expect(removeEventFromPlan(String(new ObjectId()), String(new ObjectId()))).rejects.toThrow('Forbidden');
  });

  it('refuses hard deletion of retained event histories and plan references', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    await expect(deleteEvent(String(f.event._id))).rejects.toThrow('archival');
    expect(await f.db.collection('events').countDocuments({ _id: f.event._id })).toBe(1);
    expect(await f.db.collection('badgeDeliveries').countDocuments()).toBe(4);
    const empty = new ObjectId();
    await f.db.collection('events').insertOne({ _id: empty, name: 'No history' });
    await f.db.collection('enablementPlans').insertOne({ eventIds: [empty] });
    await expect(deleteEvent(String(empty))).rejects.toThrow('archival');
  });

  it('returns an explicit private-safe 503 for unavailable API metrics and protects token-only full reports', async () => {
    const f = await fixture();
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    vi.mocked(auth).mockResolvedValue({ user: { id: 'fixture', role: UserRole.Viewer } } as never);
    const response = await withAuthorization(new NextRequest('http://localhost/api/events'), Permissions.READ, async () => {
      await canonicalizeEvents([f.event]);
      throw new Error('Should not reach partial response');
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'CANONICAL_PROJECTION_UNAVAILABLE' });
    vi.mocked(auth).mockResolvedValue(null as never);
    const full = await fullPlanReport(new NextRequest('http://localhost/api/plans/fake/report/full?token=synthetic'), { params: Promise.resolve({ id: String(new ObjectId()) }) });
    expect(full.status).toBe(401);
  });

  it('authorizes every event server mutation before any database write', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(createEventAction({} as never)).rejects.toThrow('Forbidden');
    await expect(updateEventAction(String(new ObjectId()), {} as never)).rejects.toThrow('Forbidden');
    await expect(deleteEventAction(String(new ObjectId()))).rejects.toThrow('Forbidden');
  });

  it('freezes publication data, ignores forged snapshots and requires unpublish to change scope', async () => {
    const f = await fixture();
    await ingestEventHistory(f.event._id!, f.sources, eventHistoryDigest(f.event));
    process.env.ATTENDEE_CANONICAL_AUTHORITY = 'approved';
    const published = await createReport({ slug: 'fixture', title: 'Test', teaser: '', content: 'Text', status: 'published', period: { fiscalYear: 'FY27' }, scope: { type: 'period', fiscalYear: 'FY27' }, createdAt: new Date(), updatedAt: new Date() });
    expect(published.dataSnapshot!.stats.totalBadges).toBe(3);
    await f.db.collection('events').updateOne({ _id: f.event._id }, { $set: { eventAttendees: [] } });
    const edited = await updateReport(String(published._id), { title: 'Edited', dataSnapshot: null });
    expect(edited!.dataSnapshot).toEqual(published.dataSnapshot);
    await expect(updateReport(String(published._id), { scope: { type: 'period', fiscalYear: 'FY28' } })).rejects.toThrow('Unpublish');
    expect(publicQuoteName('Jane Doe')).toBe('Jane D.');
    expect(publicQuoteName('Jane D.')).toBe('Jane D.');
    expect(publicQuoteName('private@example.com')).toBe('');
  });
});
