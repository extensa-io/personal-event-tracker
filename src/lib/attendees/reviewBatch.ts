import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import type { IAttendeeReview } from '@/server/models/attendeeReview';
import { REVIEWS, decideAttendeeReview } from '@/server/repositories/attendeeReviewRepository';
import { IdentityReconciliationError } from '@/server/repositories/attendeeIdentityRepository';

interface BatchItem { id: string; revision: number; inputDigest: string }
interface ReviewBatch {
  _id: ObjectId;
  actorId: string;
  items: BatchItem[];
  createdAt: Date;
}
/** Multi-case approval uses already-created individual previews, never score buckets.
 * Each item is an independent transaction; partial failures are truthful and retryable. */
export async function previewReviewBatch(items: BatchItem[], actorId: string, isAdmin: boolean) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 10 || !actorId || new Set(items.map(item => item?.id)).size !== items.length || items.some(item => !item || !/^[a-f\d]{24}$/i.test(item.id) || !Number.isInteger(item.revision) || !/^[a-f\d]{64}$/.test(item.inputDigest))) throw new IdentityReconciliationError('INVALID', 'Select 1–10 distinct reviewed previews');
  const db = await getDb();
  const previews = [];
  for (const item of items) {
    const record = await db.collection<IAttendeeReview>(REVIEWS).findOne({ _id: new ObjectId(item.id), actorId, status: 'pending', revision: item.revision, inputDigest: item.inputDigest });
    if (!record) throw new IdentityReconciliationError('STALE', 'A batch preview changed or belongs to another reviewer');
    if (record.scope === 'global' && !isAdmin) throw new IdentityReconciliationError('INVALID', 'Global items require an admin session');
    if (record.mergePreview?.blockers.length) throw new IdentityReconciliationError('CONFLICT', 'Resolve preview blockers before batching');
    previews.push({ id: item.id, action: record.action, name: record.case.name, selectedProfiles: record.case.candidates.filter(candidate => record.selectedAttendeeIds.includes(candidate.id)), affectedEvents: record.mergePreview?.affectedEvents ?? (record.case.eventId ? 1 : 0), affectedPlans: record.mergePreview?.affectedPlans ?? 0 });
  }
  const id = new ObjectId();
  await db.collection<ReviewBatch>('attendeeReviewBatches').insertOne({ _id: id, actorId, items, createdAt: new Date() });
  return { id: id.toHexString(), previews, explanation: 'Explicitly confirm only these reviewed items. Each item rechecks evidence and revisions; one failure does not approve or roll back other items.' };
}
export async function confirmReviewBatch(id: string, actorId: string, reason: string, isAdmin: boolean) {
  if (!/^[a-f\d]{24}$/i.test(id) || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new IdentityReconciliationError('INVALID', 'Batch ID and reason required');
  const db = await getDb();
  const batch = await db.collection<ReviewBatch>('attendeeReviewBatches').findOne({ _id: new ObjectId(id), actorId });
  if (!batch) throw new IdentityReconciliationError('NOT_FOUND', 'Batch preview unavailable');
  const results = [];
  for (const item of batch.items) {
    const record = await db.collection<IAttendeeReview>(REVIEWS).findOne({ _id: new ObjectId(item.id) });
    if (record?.scope === 'global' && !isAdmin) { results.push({ id: item.id, status: 'failed', code: 'FORBIDDEN' }); continue; }
    try {
      const result = await decideAttendeeReview({ ...item, actorId, reason, idempotencyKey: `batch-${id}-${item.id}` });
      results.push({ id: item.id, status: result.projections === 'failed' ? 'saved-projections-failed' : 'applied', ...result });
    } catch (error) {
      results.push({ id: item.id, status: 'failed', code: error instanceof IdentityReconciliationError ? error.code : 'UNAVAILABLE' });
    }
  }
  return { id, results };
}
