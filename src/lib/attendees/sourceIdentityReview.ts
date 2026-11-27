import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { reviewDigest } from './reviewCandidates';
import { IdentityReconciliationError } from '@/server/repositories/attendeeIdentityRepository';
import type { IAttendeeIdentity } from '@/server/models/attendeeHistory';
import type { IAttendee } from '@/server/models/attendee';

export type SourceDecision = 'confirmed-person' | 'shared-mailbox' | 'reassigned-mailbox' | 'insufficient-evidence';
export interface SourceIdentityDecision {
  _id: ObjectId; // source identity ID: unique, source-scoped decision
  action: SourceDecision;
  attendeeId: ObjectId | null;
  revision: number;
  actorId: string;
  reason: string;
  sourceDigest: string;
  sourceObservationDigest: string;
  createdAt: Date;
  /** Historical owner replacement is intentionally blocked, not silently migrated. */
}
interface SourcePreview {
  _id: ObjectId;
  sourceId: ObjectId;
  action: SourceDecision;
  attendeeId: ObjectId | null;
  actorId: string;
  digest: string;
  revision: number;
  createdAt: Date;
  applied?: boolean;
  reason?: string;
}
const fail = (code: 'INVALID' | 'STALE' | 'CONFLICT' | 'NOT_FOUND', message: string): never => { throw new IdentityReconciliationError(code, message); };
export const SOURCE_DECISIONS = 'attendeeSourceIdentityDecisions';
export const sourceObservationDigest = (identity: IAttendeeIdentity) => reviewDigest({ sourceKey: identity.sourceKey, provider: identity.provider, accountId: identity.accountId, observedName: identity.observedName, observedEmail: identity.observedEmail });
export async function previewSourceIdentity(sourceId: string, action: SourceDecision, attendeeId: string | null, actorId: string) {
  if (!/^[a-f\d]{24}$/i.test(sourceId) || !['confirmed-person', 'shared-mailbox', 'reassigned-mailbox', 'insufficient-evidence'].includes(action) || !actorId || attendeeId !== null && !/^[a-f\d]{24}$/i.test(attendeeId)) fail('INVALID', 'Invalid source decision');
  if ((action === 'confirmed-person') !== !!attendeeId) fail('INVALID', 'Only confirmed-person selects a global identity');
  const db = await getDb();
  const identity = await db.collection<IAttendeeIdentity>('attendeeIdentities').findOne({ _id: new ObjectId(sourceId) });
  if (!identity) return fail('NOT_FOUND', 'Source identity unavailable');
  const person = attendeeId ? await db.collection<IAttendee>('attendees').findOne({ _id: new ObjectId(attendeeId), status: { $ne: 'merged' } }) : null;
  if (attendeeId && !person) fail('INVALID', 'Select an active profile');
  if (person && await db.collection('attendeeIdentityDenials').findOne({ attendeeIds: person._id, emails: identity.observedEmail.trim().toLowerCase() })) fail('CONFLICT', 'A durable global identity rejection blocks this source confirmation');
  if (identity.attendeeId) fail('CONFLICT', 'Historical owner exists. Reviewed source/achievement migration is required; this review cannot transfer it.');
  const previous = await db.collection<SourceIdentityDecision>(SOURCE_DECISIONS).findOne({ _id: identity._id });
  if (previous?.action === 'confirmed-person') fail('CONFLICT', 'Source already has a confirmed decision; reviewed recovery required');
  const record: SourcePreview = { _id: new ObjectId(), sourceId: identity._id!, action, attendeeId: person?._id ?? null, actorId,
    digest: reviewDigest({ identity, person, previous }), revision: previous?.revision ?? 0, createdAt: new Date() };
  await db.collection<SourcePreview>('attendeeSourceIdentityPreviews').insertOne(record);
  return { id: record._id.toHexString(), action, sourceName: identity.observedName, selectedName: person?.name,
    aliasesChanged: false, attendanceChanged: false, explanation: action === 'confirmed-person' ? 'Confirm this one immutable source observation as the selected person. No aliases or attendance transfer. Histories are recalculated only by separately approved ingestion.' : 'Quarantine this source observation from current-mailbox ownership inference. No alias transfer or historical owner replacement; unresolved evidence remains in review.' };
}
export async function confirmSourceIdentity(id: string, actorId: string, reason: string) {
  if (!/^[a-f\d]{24}$/i.test(id) || typeof reason !== 'string' || !reason.trim() || reason.length > 500) fail('INVALID', 'Preview and reason required');
  const db = await getDb();
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const previews = db.collection<SourcePreview>('attendeeSourceIdentityPreviews');
      const preview = await previews.findOne({ _id: new ObjectId(id), actorId }, { session });
      if (!preview) return fail('NOT_FOUND', 'Actor-bound source preview not found');
      if (preview.applied) { if (preview.reason !== reason.trim()) fail('CONFLICT', 'Preview already applied with another reason'); return; }
      const identity = await db.collection<IAttendeeIdentity>('attendeeIdentities').findOne({ _id: preview.sourceId }, { session });
      const person = preview.attendeeId ? await db.collection<IAttendee>('attendees').findOne({ _id: preview.attendeeId, status: { $ne: 'merged' } }, { session }) : null;
      const previous = await db.collection<SourceIdentityDecision>(SOURCE_DECISIONS).findOne({ _id: preview.sourceId }, { session });
      if (!identity || identity.attendeeId || reviewDigest({ identity, person, previous }) !== preview.digest) fail('STALE', 'Source or profile evidence changed');
      if (person && await db.collection('attendeeIdentityDenials').findOne({ attendeeIds: person._id, emails: identity!.observedEmail.trim().toLowerCase() }, { session })) fail('CONFLICT', 'Global rejection blocks source confirmation');
      // Serialize decisions against ingestion and merges without rewriting the source observation.
      const sourceClaim = await db.collection('attendeeIdentities').updateOne({ _id: preview.sourceId }, { $inc: { reviewRevision: 1 } }, { session });
      if (sourceClaim.modifiedCount !== 1) fail('STALE', 'Source unavailable');
      if (person) {
        const claimed = await db.collection<IAttendee>('attendees').updateOne({ _id: person._id, status: { $ne: 'merged' }, revision: person.revision ?? { $exists: false } }, { $inc: { revision: 1 } }, { session });
        if (claimed.modifiedCount !== 1) fail('STALE', 'Selected person changed during confirmation');
      }
      await db.collection<SourceIdentityDecision>(SOURCE_DECISIONS).replaceOne({ _id: preview.sourceId }, {
        action: preview.action, attendeeId: preview.attendeeId, actorId, reason: reason.trim(),
        revision: (previous?.revision ?? 0) + 1, sourceDigest: preview.digest, sourceObservationDigest: sourceObservationDigest(identity!), createdAt: new Date(),
      }, { upsert: true, session });
      await previews.updateOne({ _id: preview._id }, { $set: { applied: true, reason: reason.trim() } }, { session });
    });
  } finally { await session.endSession(); }
  return { ok: true, aliasesChanged: false, attendanceChanged: false };
}
