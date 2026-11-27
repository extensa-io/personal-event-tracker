import { ObjectId, type ClientSession } from 'mongodb';
import { getDb } from '@/lib/db';
import { buildReviewCases, reviewDigest, reviewEmails } from '@/lib/attendees/reviewCandidates';
import type { IAttendee } from '@/server/models/attendee';
import type { IEvent } from '@/server/models/event';
import type { IAttendeeReview, IGlobalIdentityDenial, ReviewAction, ReviewCase, ReviewPreviewDTO } from '@/server/models/attendeeReview';
import { IdentityReconciliationError, mergeAttendees, previewEmailOverlapMerge } from './attendeeIdentityRepository';
import { recalculateEventBadgeAttribution } from '@/lib/badgeSync';

export const REVIEWS = 'attendeeIdentityReviews';
export const DENIALS = 'attendeeIdentityDenials';
const fail = (code: 'INVALID' | 'STALE' | 'NOT_FOUND' | 'CONFLICT' | 'ALREADY_APPLIED', message: string): never => { throw new IdentityReconciliationError(code, message); };
export const REVIEW_ACTIONS: ReviewAction[] = ['same-person', 'event-attribution', 'different-people', 'off-roster', 'defer'];

export async function currentReviewCases(session?: ClientSession): Promise<ReviewCase[]> {
  const db = await getDb();
  // Explicit limits fail closed rather than silently omitting strong conflicts.
  const events = await db.collection<IEvent>('events').find({}, { session, maxTimeMS: 5000, projection: {
    name: 1, eventAttendees: 1, badgeEmailConflicts: 1, possibleMatches: 1, unlinkedEarners: 1,
    badgeDuplicateReviewGroups: 1, badgeEarnerAssignments: 1, rejectedMatches: 1, attendeeIdentityRevision: 1,
  } }).limit(1001).toArray();
  const profiles = await db.collection<IAttendee>('attendees').find({}, { session, maxTimeMS: 5000, projection: {
    name: 1, emails: 1, company: 1, nameVariants: 1, status: 1, revision: 1,
  } }).limit(20001).toArray();
  if (events.length > 1000 || profiles.length > 20000) fail('CONFLICT', 'Review discovery capacity exceeded; indexed discovery is required. No complete queue can be claimed.');
  const histories = await db.collection('attendeeIdentities').find({ state: { $in: ['unresolved', 'conflict'] } }, { session, maxTimeMS: 5000 }).limit(5001).toArray();
  if (histories.length > 5000) fail('CONFLICT', 'Source identity review capacity exceeded; no complete queue can be claimed');
  const sourceCases: ReviewCase[] = [];
  for (const identity of histories) {
    // Use the same conservative candidate generator; never manufacture event attendance.
    const generated = buildReviewCases([{ _id: identity._id, name: 'Private source identity', unlinkedEarners: [{ name: identity.observedName ?? '', emails: identity.observedEmail ? [identity.observedEmail] : [], badges: [] }] } as unknown as IEvent], profiles).filter(item => item.eventId);
    for (const item of generated) {
      const { eventId: _eventId, eventName: _eventName, ...value } = item;
      void _eventId; void _eventName;
      sourceCases.push({ ...value, key: `source:${identity._id}`, fingerprint: reviewDigest({ identity, candidateFingerprint: item.fingerprint }), warnings: [...item.warnings, 'Unresolved historical source account. Global owner assignment requires reviewed provenance; no event-only decision is available.'] });
    }
  }
  return [...buildReviewCases(events, profiles), ...sourceCases].sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));
}

export async function listAttendeeReviews(page = 1, eventId?: string) {
  if (!Number.isInteger(page) || page < 1 || page > 400 || eventId && !/^[a-f\d]{24}$/i.test(eventId)) fail('INVALID', 'Invalid queue page or event scope');
  const db = await getDb();
  const cases = (await currentReviewCases()).filter(item => !eventId || item.eventId === eventId);
  const decisions = await db.collection<IAttendeeReview>(REVIEWS).find({ status: 'decided' }, { maxTimeMS: 5000 }).toArray();
  const resolved = new Set(decisions.map(item => `${item.key}:${item.case.fingerprint}`));
  const events = await db.collection<IEvent>('events').find({ _id: { $in: cases.flatMap(item => item.eventId ? [new ObjectId(item.eventId)] : []) } }, { projection: { badgeEarnerAssignments: 1 } }).toArray();
  const eventById = new Map(events.map(event => [event._id!.toHexString(), event]));
  const pending = cases.filter(item => {
    if (resolved.has(`${item.key}:${item.fingerprint}`)) return false;
    const assignment = eventById.get(item.eventId ?? '')?.badgeEarnerAssignments?.find(assignment => reviewDigest(reviewEmails(assignment.emails)) === reviewDigest(item.emails));
    if (assignment && decisions.some(decision => decision.key === item.key && ((decision.action === 'off-roster' && assignment.attendeeId === null) || (decision.action === 'event-attribution' && decision.selectedAttendeeIds[0] === assignment.attendeeId)))) return false;
    return true;
  });
  return { rows: pending.slice((page - 1) * 25, page * 25), total: pending.length, page, pageSize: 25 };
}

function explanation(action: ReviewAction) {
  return {
    'same-person': 'Globally consolidate the explicitly selected profiles and aliases. This does not confirm attendance at any new event. Source histories retain provenance. Published report snapshots are not rewritten.',
    'event-attribution': 'Attribute this earner’s badges to the selected existing roster member in this event only. No aliases, global identities or global achievements change.',
    'different-people': 'Record a global identity rejection for the selected profiles/observed email pair. This is not an event attendance rejection and does not remove roster entries.',
    'off-roster': 'Record a null badge attribution for this event. No global identity rejection or achievement deletion, and no removal of imported attendance evidence.',
    defer: 'Record insufficient evidence for this case snapshot. A changed source snapshot can reopen review. No identity, attendance or metric changes.',
  }[action];
}

export async function previewAttendeeReview(key: string, fingerprint: string, action: ReviewAction, selectedIds: string[], actorId: string): Promise<ReviewPreviewDTO> {
  if (!key || key.length > 200 || !/^[a-f\d]{64}$/.test(fingerprint) || !REVIEW_ACTIONS.includes(action) || !actorId || !Array.isArray(selectedIds) || selectedIds.length > 24 || selectedIds.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) || new Set(selectedIds).size !== selectedIds.length) fail('INVALID', 'Invalid review preview');
  const item = (await currentReviewCases()).find(item => item.key === key);
  if (!item) return fail('NOT_FOUND', 'Review case no longer exists');
  if (item.fingerprint !== fingerprint) fail('STALE', 'Review evidence changed; reload the queue');
  const selectedAttendeeIds = selectedIds.map(id => id.toLowerCase()).sort();
  if (selectedAttendeeIds.some(id => !item.candidates.some(candidate => candidate.id === id))) fail('INVALID', 'Choose only displayed candidates');
  if (action === 'same-person' && selectedAttendeeIds.length < 2) fail('INVALID', 'Explicitly select at least two profiles for global consolidation');
  if (action === 'different-people' && !selectedAttendeeIds.length) fail('INVALID', 'Select rejected candidates');
  if (action === 'different-people' && !item.emails.length && selectedAttendeeIds.length < 2) fail('INVALID', 'Select at least two different profiles');
  if (action === 'event-attribution' && (selectedAttendeeIds.length !== 1 || !item.candidates.some(candidate => candidate.id === selectedAttendeeIds[0] && candidate.onRoster))) fail('INVALID', 'Select exactly one existing event roster member');
  if (['event-attribution', 'off-roster'].includes(action) && (!item.eventId || !item.emails.length)) fail('INVALID', 'This action requires an event badge-earner identity');
  if (['off-roster', 'defer'].includes(action) && selectedAttendeeIds.length) fail('INVALID', 'This action does not select a profile');
  const db = await getDb();
  if (['event-attribution', 'off-roster'].includes(action)) {
    const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(item.eventId) });
    if (!event?.badgedUsers?.some(user => reviewDigest(reviewEmails(user.emails)) === reviewDigest(item.emails))) fail('CONFLICT', 'Earner not present in current badge sources; refresh before attribution');
  }
  const mergePreview = action === 'same-person' ? await previewEmailOverlapMerge(selectedAttendeeIds, true) : undefined;
  if (mergePreview && mergePreview.attendeeIds.some(id => !selectedAttendeeIds.includes(id.toHexString()))) fail('CONFLICT', 'Exact-email closure includes additional profiles. Review all of them before consolidation.');
  if (action === 'different-people') {
    const selected = item.candidates.filter(candidate => selectedAttendeeIds.includes(candidate.id));
    if (selected.some(candidate => candidate.emails.some(email => item.emails.includes(email)))) fail('CONFLICT', 'A rejected candidate already owns an observed email; review historical ownership/reassignment separately');
  }
  const inputDigest = reviewDigest({ fingerprint: item.fingerprint, action, selectedAttendeeIds, mergePreview });
  const record: IAttendeeReview = { key, revision: 0, status: 'pending', case: item, action, selectedAttendeeIds, mergePreview, inputDigest, actorId, createdAt: new Date(),
    scope: action === 'same-person' || action === 'different-people' ? 'global' : action === 'defer' ? 'review' : 'event' };
  const inserted = await db.collection<IAttendeeReview>(REVIEWS).insertOne(record);
  return { id: inserted.insertedId.toHexString(), revision: 0, action, inputDigest, selectedAttendeeIds, case: item,
    impact: { aliases: mergePreview?.aliases ?? [], events: mergePreview?.affectedEvents ?? (item.eventId ? 1 : 0), plans: mergePreview?.affectedPlans ?? 0, histories: mergePreview?.affectedHistoryRecords ?? 0, blockers: mergePreview?.blockers ?? [] }, explanation: explanation(action) };
}

export async function decideAttendeeReview(input: { id: string; revision: number; inputDigest: string; idempotencyKey: string; reason: string; actorId: string }) {
  if (!/^[a-f\d]{24}$/i.test(input.id) || !Number.isInteger(input.revision) || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500 || !/^[a-zA-Z\d_-]{8,100}$/.test(input.idempotencyKey) || !/^[a-f\d]{64}$/.test(input.inputDigest) || !input.actorId) fail('INVALID', 'Valid preview, revision, reason and idempotency key required');
  const db = await getDb();
  const session = db.client.startSession();
  let eventIds: string[] = [];
  let canonicalId: ObjectId | undefined;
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
        eventIds = record.mergePreview ? (await db.collection<IEvent>('events').find({ 'eventAttendees.attendeeId': canonicalId }, { session, projection: { _id: 1 } }).toArray()).map(event => event._id.toHexString()) : record.case.eventId && ['event-attribution', 'off-roster'].includes(record.action) ? [record.case.eventId] : [];
        return;
      }
      if (record.revision !== input.revision) fail('STALE', 'Preview revision changed');
      const current = (await currentReviewCases(session)).find(item => item.key === record.key);
      if (!current || current.fingerprint !== record.case.fingerprint) return fail('STALE', 'Review evidence changed; create a new preview');
      // Claim every candidate: rejection and merge cannot race past each other.
      for (const candidate of current.candidates) {
        const claimed = await db.collection<IAttendee>('attendees').updateOne({ _id: new ObjectId(candidate.id), status: { $ne: 'merged' } }, { $inc: { reviewRevision: 1 } }, { session });
        if (claimed.modifiedCount !== 1) fail('STALE', 'Candidate changed');
      }
      if (record.action === 'same-person') {
        canonicalId = await mergeAttendees({ attendeeIds: record.selectedAttendeeIds, expectedRevisions: record.mergePreview!.revisionById, idempotencyKey: `review-${input.idempotencyKey}`, actorId: input.actorId, reason: input.reason.trim(), reviewId: input.id, session });
        eventIds = (await db.collection<IEvent>('events').find({ 'eventAttendees.attendeeId': canonicalId }, { session, projection: { _id: 1 } }).toArray()).map(event => event._id.toHexString());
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
      const applied = await reviews.updateOne({ _id: record._id, revision: input.revision, status: 'pending' }, { $set: { status: 'decided', decidedAt: new Date(), reason: input.reason.trim(), idempotencyKey: input.idempotencyKey, ...(canonicalId ? { canonicalId } : {}) }, $inc: { revision: 1 } }, { session });
      if (applied.modifiedCount !== 1) fail('STALE', 'Review changed during approval');
    });
  } finally { await session.endSession(); }
  // No external fetch in a transaction. Metrics always use the shared badge-sync boundary.
  try {
    for (const eventId of eventIds) await recalculateEventBadgeAttribution(eventId);
    return { ok: true, canonicalId: canonicalId?.toHexString(), projections: 'complete' as const };
  } catch {
    return { ok: true, canonicalId: canonicalId?.toHexString(), projections: 'failed' as const, error: 'Decision saved, but event/plan recalculation failed. Retry this same confirmation to repair the cascade.' };
  }
}
