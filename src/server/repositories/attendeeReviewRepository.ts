import { ObjectId, type ClientSession } from 'mongodb';
import { getDb } from '@/lib/db';
import { buildReviewCases, reviewDigest, reviewEmails, reviewEventObservations, duplicateDismissalDigest } from '@/lib/attendees/reviewCandidates';
import type { IAttendee } from '@/server/models/attendee';
import type { IEvent } from '@/server/models/event';
import type { IAttendeeReview, IGlobalIdentityDenial, ReviewAction, ReviewCase, ReviewPreviewDTO } from '@/server/models/attendeeReview';
import { IdentityReconciliationError, mergeAttendees, previewEmailOverlapMerge } from './attendeeIdentityRepository';
import { recalculatePlanAttendees } from '@/lib/plans';
import { checkpointIdentityDigest } from '@/lib/attendees/projections';
import { recalculateEventBadgeAttribution } from '@/lib/badgeSync';
import { canonicalAuthorityEnabled } from '@/lib/attendees/authority';
import type { IAttendeeProjectionState } from '@/server/models/attendeeHistory';

export const REVIEWS = 'attendeeIdentityReviews';
export const DENIALS = 'attendeeIdentityDenials';
const fail = (code: 'INVALID' | 'STALE' | 'NOT_FOUND' | 'CONFLICT' | 'ALREADY_APPLIED', message: string): never => { throw new IdentityReconciliationError(code, message); };
export const REVIEW_ACTIONS: ReviewAction[] = ['same-person', 'event-attribution', 'different-people', 'off-roster', 'defer', 'not-duplicate'];

export async function currentReviewCases(session?: ClientSession, eventId?: string): Promise<ReviewCase[]> {
  const db = await getDb();
  // Explicit limits fail closed rather than silently omitting strong conflicts.
  const events = await db.collection<IEvent>('events').find(eventId ? { _id: new ObjectId(eventId) } : {}, { session, maxTimeMS: 5000, projection: {
    name: 1, eventAttendees: 1, badgeEmailConflicts: 1, possibleMatches: 1, unlinkedEarners: 1,
    badgeDuplicateReviewGroups: 1, badgeEarnerAssignments: 1, rejectedMatches: 1, attendeeIdentityRevision: 1,
  } }).limit(1001).toArray();
  if (events.length > 1000) fail('CONFLICT', 'Review discovery capacity exceeded; indexed discovery is required. No complete queue can be claimed.');
  const histories = eventId ? [] : await db.collection('attendeeIdentities').find({ state: { $in: ['unresolved', 'conflict'] } }, { session, maxTimeMS: 5000 }).limit(5001).toArray();
  if (histories.length > 5000) fail('CONFLICT', 'Source identity review capacity exceeded; no complete queue can be claimed');
  if (canonicalAuthorityEnabled()) {
    const checkpoints = await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').find(eventId ? { _id: new ObjectId(eventId) } : {}, { session, maxTimeMS: 5000 }).limit(1001).toArray();
    if (checkpoints.length > 1000) fail('CONFLICT', 'Checkpoint review capacity exceeded');
    const neededDeliveries = checkpoints.flatMap(c => c.earned.filter(o => !o.staff && !o.notOnRoster && !o.attributedAttendeeId).map(o => o.deliveryId));
    const deliveries = await db.collection('badgeDeliveries').find({ _id: { $in: neededDeliveries } }, { session, projection: { source: 1 }, maxTimeMS: 5000 }).toArray();
    const deliveryById = new Map(deliveries.map(d => [String(d._id), d]));
    for (const checkpoint of checkpoints) {
      const event = events.find(e => String(e._id) === String(checkpoint._id));
      if (!event) continue;
      // Event attribution issues remain independently reviewable even with a known global owner.
      for (const earned of checkpoint.earned.filter(o => !o.staff && !o.notOnRoster && !o.attributedAttendeeId)) {
        const delivery = deliveryById.get(String(earned.deliveryId));
        if (!delivery) fail('CONFLICT', 'Review source delivery missing; queue completeness unavailable');
        const row = { name: delivery!.source.name, emails: delivery!.source.email ? [delivery!.source.email] : [], badges: [earned.badgeName] };
        event.unlinkedEarners = [...(event.unlinkedEarners ?? []), row];
      }
    }
  }
  // A single-event page with no review evidence needs no global profile lookup.
  // Other events and global profile-duplicate discovery are never included in it.
  if (eventId && !events.some(event => reviewEventObservations(event).length)) return [];
  const profiles = await db.collection<IAttendee>('attendees').find({}, { session, maxTimeMS: 5000, projection: {
    name: 1, emails: 1, company: 1, nameVariants: 1, status: 1, revision: 1,
  } }).limit(20001).toArray();
  if (profiles.length > 20000) fail('CONFLICT', 'Review discovery capacity exceeded; indexed discovery is required. No complete queue can be claimed.');
  const sourceCases: ReviewCase[] = [];
  for (const identity of histories) {
    // Use the same conservative candidate generator; never manufacture event attendance.
    const generated = buildReviewCases([{ _id: identity._id, name: 'Private source identity', unlinkedEarners: [{ name: identity.observedName ?? '', emails: identity.observedEmail ? [identity.observedEmail] : [], badges: [] }] } as unknown as IEvent], profiles, { includeProfileDuplicates: false }).filter(item => item.eventId);
    for (const item of generated) {
      const { eventId: _eventId, eventName: _eventName, ...value } = item;
      void _eventId; void _eventName;
      sourceCases.push({ ...value, key: `source:${identity._id}`, fingerprint: reviewDigest({ identity, candidateFingerprint: item.fingerprint }), warnings: [...item.warnings, 'Unresolved historical source account. Global owner assignment requires reviewed provenance; no event-only decision is available.'] });
    }
  }
  return [...buildReviewCases(events, profiles, { includeProfileDuplicates: !eventId }), ...sourceCases].sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));
}

async function pendingAttendeeReviews(eventId?: string, view: 'all' | 'duplicates' = 'all') {
  const db = await getDb();
  const cases = await currentReviewCases(undefined, eventId);
  if (!cases.length) return [];
  const scope = eventId ? { 'case.eventId': eventId } : null;
  // Same-person merges are global, even when reviewed from one event. Other
  // decisions (dismissal/attribution) remain scoped to their original cases.
  const decisions = await db.collection<IAttendeeReview>(REVIEWS).find({ status: 'decided',
    ...(scope ? { $or: [scope, { action: 'same-person' }] } : {}),
  }, { maxTimeMS: 5000 }).toArray();
  const resolved = new Set(decisions.map(item => `${item.key}:${item.case.fingerprint}`));
  const dismissed = new Set(decisions.filter(item => item.action === 'not-duplicate')
    .map(item => `${item.key}:${duplicateDismissalDigest(item.case)}`));
  const events = await db.collection<IEvent>('events').find({ _id: { $in: cases.flatMap(item => item.eventId ? [new ObjectId(item.eventId)] : []) } }, { projection: { badgeEarnerAssignments: 1 } }).toArray();
  const eventById = new Map(events.map(event => [event._id!.toHexString(), event]));
  const pending = cases.filter(item => {
    // Duplicate review requires multiple distinct active profiles. A badge
    // observation plus its single owner is not two identities to merge.
    // Keep attribution/source cases in the underlying queue, not this view.
    if (view === 'duplicates' && new Set(item.candidates.map(candidate => candidate.id)).size < 2) return false;
    if (resolved.has(`${item.key}:${item.fingerprint}`) || dismissed.has(`${item.key}:${duplicateDismissalDigest(item)}`)) return false;
    // A merge intentionally changes candidate revisions, IDs and email lists.
    // Do not reopen its now-single-owner case just because that fingerprint
    // changed. Only suppress evidence already covered by the saved merge;
    // new addresses, competing profiles and incomplete repairs remain visible.
    if (item.emails.length && decisions.some(decision => {
      if (decision.action !== 'same-person' || !decision.canonicalId || (decision.pendingProjectionEventIds?.length || decision.pendingProjectionPlanIds?.length)) return false;
      const owner = item.candidates.find(candidate => candidate.id === String(decision.canonicalId));
      if (!owner) return false;
      // Weak name suggestions are not new ownership conflicts. Preserve real
      // competing owners/referenced candidates, not arbitrary common-name hits.
      const competing = item.candidates.some(candidate => candidate.id !== owner.id && (
        candidate.emails.some(email => item.emails.includes(email)) ||
        candidate.evidence.includes('Recorded review candidate/competing owner')
      ));
      if (competing) return false;
      const reviewedEmails = new Set(reviewEmails(decision.mergePreview?.aliases ?? []));
      const ownedEmails = new Set(owner.emails);
      return item.emails.every(email => reviewedEmails.has(email) && ownedEmails.has(email));
    })) return false;
    const assignment = eventById.get(item.eventId ?? '')?.badgeEarnerAssignments?.find(assignment => reviewDigest(reviewEmails(assignment.emails)) === reviewDigest(item.emails));
    if (assignment && decisions.some(decision => decision.key === item.key && ((decision.action === 'off-roster' && assignment.attendeeId === null) || (decision.action === 'event-attribution' && decision.selectedAttendeeIds[0] === assignment.attendeeId)))) return false;
    return true;
  });
  return pending;
}

export async function listAttendeeReviews(page = 1, eventId?: string, view: 'all' | 'duplicates' = 'all') {
  if (!Number.isInteger(page) || page < 1 || page > 400 || eventId && !/^[a-f\d]{24}$/i.test(eventId)) fail('INVALID', 'Invalid queue page or event scope');
  const pending = await pendingAttendeeReviews(eventId, view);
  return { rows: pending.slice((page - 1) * 25, page * 25), total: pending.length, page, pageSize: 25 };
}

function explanation(action: ReviewAction) {
  return {
    'same-person': 'Globally consolidate the explicitly selected profiles and aliases. This does not confirm attendance at any new event. Source histories retain provenance. Published report snapshots are not rewritten.',
    'event-attribution': 'Attribute this earner’s badges to the selected existing roster member in this event only. No aliases, global identities or global achievements change.',
    'different-people': 'Record a global identity rejection for the selected profiles/observed email pair. This is not an event attendance rejection and does not remove roster entries.',
    'off-roster': 'Record a null badge attribution for this event. No global identity rejection or achievement deletion, and no removal of imported attendance evidence.',
    'not-duplicate': 'Mark this review item as checked and not a duplicate for the current information. No profiles, badge assignments, attendance or identity rejections change. Changed information can reopen review.',
    defer: 'Record insufficient evidence for this case snapshot. A changed source snapshot can reopen review. No identity, attendance or metric changes.',
  }[action];
}

export async function previewAttendeeReview(key: string, fingerprint: string, action: ReviewAction, selectedIds: string[], actorId: string): Promise<ReviewPreviewDTO> {
  if (!key || key.length > 200 || !/^[a-f\d]{64}$/.test(fingerprint) || !REVIEW_ACTIONS.includes(action) || !actorId || !Array.isArray(selectedIds) || selectedIds.length > 24 || selectedIds.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) || new Set(selectedIds).size !== selectedIds.length) fail('INVALID', 'Invalid review preview');
  const scopedEventId = key.match(/^event:([a-f\d]{24}):/i)?.[1];
  const item = (await currentReviewCases(undefined, scopedEventId)).find(item => item.key === key);
  if (!item) return fail('NOT_FOUND', 'Review case no longer exists');
  if (item.fingerprint !== fingerprint) fail('STALE', 'Review evidence changed; reload the queue');
  const selectedAttendeeIds = selectedIds.map(id => id.toLowerCase()).sort();
  if (selectedAttendeeIds.some(id => !item.candidates.some(candidate => candidate.id === id))) fail('INVALID', 'Choose only displayed candidates');
  if (action === 'same-person' && selectedAttendeeIds.length < 2) fail('INVALID', 'Explicitly select at least two profiles for global consolidation');
  if (action === 'different-people' && !selectedAttendeeIds.length) fail('INVALID', 'Select rejected candidates');
  if (action === 'different-people' && !item.emails.length && selectedAttendeeIds.length < 2) fail('INVALID', 'Select at least two different profiles');
  if (action === 'event-attribution' && (selectedAttendeeIds.length !== 1 || !item.candidates.some(candidate => candidate.id === selectedAttendeeIds[0] && candidate.onRoster))) fail('INVALID', 'Select exactly one existing event roster member');
  if (['event-attribution', 'off-roster'].includes(action) && (!item.eventId || !item.emails.length)) fail('INVALID', 'This action requires an event badge-earner identity');
  if (['off-roster', 'defer', 'not-duplicate'].includes(action) && selectedAttendeeIds.length) fail('INVALID', 'This action does not select a profile');
  const db = await getDb();
  if (['event-attribution', 'off-roster'].includes(action)) {
    const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(item.eventId) });
    const legacyPresent = event?.badgedUsers?.some(user => reviewDigest(reviewEmails(user.emails)) === reviewDigest(item.emails));
    let retainedPresent = false;
    if (canonicalAuthorityEnabled() && event) {
      const checkpoint = await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').findOne({ _id: event._id });
      const deliveries = await db.collection('badgeDeliveries').find({ _id: { $in: checkpoint?.earned.map(o => o.deliveryId) ?? [] }, 'source.email': { $in: item.emails } }, { projection: { _id: 1 } }).toArray();
      retainedPresent = deliveries.length > 0;
    }
    if (!legacyPresent && !retainedPresent) fail('CONFLICT', 'Earner not present in current badge sources; refresh before attribution');
  }
  const mergePreview = action === 'same-person' ? await previewEmailOverlapMerge(selectedAttendeeIds, true) : undefined;
  if (mergePreview && mergePreview.attendeeIds.some(id => !selectedAttendeeIds.includes(id.toHexString()))) fail('CONFLICT', 'Exact-email closure includes additional profiles. Review all of them before consolidation.');
  if (action === 'different-people') {
    const selected = item.candidates.filter(candidate => selectedAttendeeIds.includes(candidate.id));
    if (selected.some(candidate => candidate.emails.some(email => item.emails.includes(email)))) fail('CONFLICT', 'A rejected candidate already owns an observed email; review historical ownership/reassignment separately');
  }
  const inputDigest = reviewDigest({ fingerprint: item.fingerprint, action, selectedAttendeeIds, mergePreview });
  const record: IAttendeeReview = { key, revision: 0, status: 'pending', case: item, action, selectedAttendeeIds, mergePreview, inputDigest, actorId, createdAt: new Date(),
    scope: action === 'same-person' || action === 'different-people' ? 'global' : ['defer', 'not-duplicate'].includes(action) ? 'review' : 'event' };
  const inserted = await db.collection<IAttendeeReview>(REVIEWS).insertOne(record);
  return { id: inserted.insertedId.toHexString(), revision: 0, action, inputDigest, selectedAttendeeIds, case: item,
    impact: { aliases: mergePreview?.aliases ?? [], events: mergePreview?.affectedEvents ?? (item.eventId && ['event-attribution', 'off-roster'].includes(action) ? 1 : 0), plans: mergePreview?.affectedPlans ?? 0, histories: mergePreview?.affectedHistoryRecords ?? 0, blockers: mergePreview?.blockers ?? [] }, explanation: explanation(action) };
}

/** Canonical identity policy fingerprints are global, so all checkpoints need refresh
 * after a merge; roster-only discovery misses off-roster earned histories. */
async function mergeProjectionEventIds(canonicalId: ObjectId | undefined, session: ClientSession, selectedIds: string[] = [], aliases: string[] = []): Promise<string[]> {
  const db = await getDb();
  const rosterEvents = await db.collection<IEvent>('events').find({ 'eventAttendees.attendeeId': canonicalId }, { session, projection: { _id: 1 } }).toArray();
  if (!canonicalAuthorityEnabled()) return rosterEvents.map(e => String(e._id));
  const checkpoints = await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').find({ $or: [
    { identityDependencies: { $exists: false } },
    { 'identityDependencies.attendeeIds': { $in: [...selectedIds.map(id => new ObjectId(id)), ...(canonicalId ? [canonicalId] : [])] } },
    { 'identityDependencies.emails': { $in: reviewEmails(aliases) } },
    { 'earned.ownerId': { $in: selectedIds.map(id => new ObjectId(id)) } },
    { 'earned.attributedAttendeeId': { $in: selectedIds.map(id => new ObjectId(id)) } },
  ] }, { session }).toArray();
  const attendees = await db.collection<IAttendee>('attendees').find({}, { session }).toArray();
  // Legacy checkpoints retain global freshness until rebuilt. Scoped
  // checkpoints need repair only when their actual identity dependencies changed.
  const changed = checkpoints.filter(checkpoint => checkpoint.identityDigest !== checkpointIdentityDigest(checkpoint, attendees));
  return [...new Set([...rosterEvents, ...changed].map(e => String(e._id)))];
}

export async function decideAttendeeReview(input: { id: string; revision: number; inputDigest: string; idempotencyKey: string; reason: string; actorId: string }) {
  if (!/^[a-f\d]{24}$/i.test(input.id) || !Number.isInteger(input.revision) || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500 || !/^[a-zA-Z\d_-]{8,100}$/.test(input.idempotencyKey) || !/^[a-f\d]{64}$/.test(input.inputDigest) || !input.actorId) fail('INVALID', 'Valid preview, revision, reason and idempotency key required');
  const db = await getDb();
  const session = db.client.startSession();
  let eventIds: string[] = [];
  let canonicalId: ObjectId | undefined;
  let planIds: string[] = [];
  try {
    await session.withTransaction(async () => {
      eventIds = [];
      const reviews = db.collection<IAttendeeReview>(REVIEWS);
      const record = await reviews.findOne({ _id: new ObjectId(input.id) }, { session });
      if (!record) return fail('NOT_FOUND', 'Review preview not found');
      if (record.actorId !== input.actorId || record.inputDigest !== input.inputDigest) fail('CONFLICT', 'Preview belongs to a different actor or input');
      if (record.status === 'decided') {
        if (record.idempotencyKey !== input.idempotencyKey || record.reason !== input.reason.trim()) fail('ALREADY_APPLIED', 'Review already decided');
        canonicalId = record.canonicalId;
        // Re-running an idempotent decision repairs an interrupted projection cascade.
        eventIds = record.pendingProjectionEventIds ?? record.projectionEventIds ?? (record.mergePreview ? await mergeProjectionEventIds(canonicalId, session, record.selectedAttendeeIds, record.mergePreview?.aliases) : record.case.eventId && ['event-attribution', 'off-roster'].includes(record.action) ? [record.case.eventId] : []);
        planIds = record.pendingProjectionPlanIds ?? (eventIds.length ? (await db.collection('enablementPlans').find({ eventIds: { $in: eventIds.map(id => new ObjectId(id)) } }, { session, projection: { _id: 1 } }).toArray()).map(plan => String(plan._id)) : []);
        if (!record.pendingProjectionPlanIds) await reviews.updateOne({ _id: record._id }, { $set: { projectionPlanIds: planIds, pendingProjectionPlanIds: planIds } }, { session });
        return;
      }
      if (record.revision !== input.revision) fail('STALE', 'Preview revision changed');
      const current = (await currentReviewCases(session, record.case.eventId)).find(item => item.key === record.key);
      if (!current || current.fingerprint !== record.case.fingerprint) return fail('STALE', 'Review evidence changed; create a new preview');
      // Claim every candidate: rejection and merge cannot race past each other.
      if (record.action !== 'not-duplicate' && current.candidates.length) {
        const claimed = await db.collection<IAttendee>('attendees').updateMany({
          _id: { $in: current.candidates.map(candidate => new ObjectId(candidate.id)) }, status: { $ne: 'merged' },
        }, { $inc: { reviewRevision: 1 } }, { session });
        if (claimed.modifiedCount !== current.candidates.length) fail('STALE', 'Candidate changed');
      }
      if (record.action === 'same-person') {
        canonicalId = await mergeAttendees({ attendeeIds: record.selectedAttendeeIds, expectedRevisions: record.mergePreview!.revisionById, idempotencyKey: `review-${input.idempotencyKey}`, actorId: input.actorId, reason: input.reason.trim(), reviewId: input.id, session });
        eventIds = await mergeProjectionEventIds(canonicalId, session, record.selectedAttendeeIds, record.mergePreview?.aliases);
      } else if (record.action === 'different-people') {
        await db.collection<IGlobalIdentityDenial>(DENIALS).insertOne({ attendeeIds: record.selectedAttendeeIds.map(id => new ObjectId(id)), emails: record.case.emails,
          reviewId: record._id!, actorId: input.actorId, reason: input.reason.trim(), createdAt: new Date() }, { session });
      } else if (['event-attribution', 'off-roster'].includes(record.action)) {
        const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(record.case.eventId) }, { session });
        if (!event) return fail('NOT_FOUND', 'Event not found');
        const identityKey = reviewDigest(record.case.emails);
        const assignments = (event.badgeEarnerAssignments ?? []).filter(assignment => reviewDigest(reviewEmails(assignment.emails)) !== identityKey);
        assignments.push({ emails: record.case.emails, attendeeId: record.action === 'off-roster' ? null : record.selectedAttendeeIds[0] });
        const patch = await db.collection<IEvent>('events').updateOne({ _id: event._id, attendeeIdentityRevision: event.attendeeIdentityRevision ?? { $exists: false } },
          { $set: { badgeEarnerAssignments: assignments }, $inc: { attendeeIdentityRevision: 1 } }, { session });
        if (patch.modifiedCount !== 1) fail('STALE', 'Event changed during review');
        eventIds = [record.case.eventId!];
      }
      planIds = eventIds.length ? (await db.collection('enablementPlans').find({ eventIds: { $in: eventIds.map(id => new ObjectId(id)) } }, { session, projection: { _id: 1 } }).toArray()).map(plan => String(plan._id)) : [];
      const applied = await reviews.updateOne({ _id: record._id, revision: input.revision, status: 'pending' }, { $set: { status: 'decided', decidedAt: new Date(), reason: input.reason.trim(), idempotencyKey: input.idempotencyKey, projectionEventIds: eventIds, pendingProjectionEventIds: eventIds, projectionPlanIds: planIds, pendingProjectionPlanIds: planIds, ...(canonicalId ? { canonicalId } : {}) }, $inc: { revision: 1 } }, { session });
      if (applied.modifiedCount !== 1) fail('STALE', 'Review changed during approval');
    });
  } finally { await session.endSession(); }
  // No external fetch in a transaction. Metrics always use the shared badge-sync boundary.
  try {
    // Attempt every event even when an earlier plan still sees another stale
    // checkpoint. A second pass repairs those plan cascades after history rebuilds.
    // Bound synchronous repair; remaining IDs stay durable for explicit retry.
    // This is not a background executor and never claims a queued repair.
    const selectedRepairIds = eventIds.slice(0, 5);
    const failed: string[] = eventIds.slice(5);
    for (const eventId of selectedRepairIds) {
      try {
        await recalculateEventBadgeAttribution(eventId, { deferPlans: true });
        await db.collection<IAttendeeReview>(REVIEWS).updateOne({ _id: new ObjectId(input.id) }, { $pull: { pendingProjectionEventIds: eventId } });
      } catch { failed.push(eventId); }
    }
    // Plans wait for ready histories. Plan-only retries never rewrite events.
    if (failed.length) throw new Error('Projection repair incomplete');
    for (const planId of planIds.slice(0, 5)) {
      await recalculatePlanAttendees(planId);
      await db.collection<IAttendeeReview>(REVIEWS).updateOne({ _id: new ObjectId(input.id) }, { $pull: { pendingProjectionPlanIds: planId } });
    }
    if (planIds.length > 5) throw new Error('Plan repair needs another batch');
    return { ok: true, canonicalId: canonicalId?.toHexString(), projections: 'complete' as const };
  } catch {
    const record = await db.collection<IAttendeeReview>(REVIEWS).findOne({ _id: new ObjectId(input.id) }, { projection: { pendingProjectionEventIds: 1, pendingProjectionPlanIds: 1 } });
    const remaining = record?.pendingProjectionEventIds?.length ?? eventIds.length;
    return { ok: true, canonicalId: canonicalId?.toHexString(), projections: 'failed' as const,
      remainingRepairs: remaining, repairProgress: Math.max(0, eventIds.length - remaining) + Math.max(0, planIds.length - (record?.pendingProjectionPlanIds?.length ?? planIds.length)),
      remainingPlanRepairs: record?.pendingProjectionPlanIds?.length ?? 0,
      error: 'Profiles merged; some event or plan updates are still pending. Retry update to continue without merging again.' };
  }
}
