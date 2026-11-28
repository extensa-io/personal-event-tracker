import { BSON, ObjectId, type Db, type Document } from 'mongodb';
import { createHash } from 'node:crypto';
import { verifyBackup, type MigrationBackup, MIGRATION_BACKUP_COLLECTIONS } from './migration';
import { HISTORY_COLLECTIONS } from '@/server/repositories/attendeeHistoryRepository';

export const COHORT_RECOVERY = 'attendeeMigrationRecoveryReceipts';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const documentHash = (document: Document) => hash(BSON.serialize(document));
interface Change { collection: string; id: ObjectId; before: Uint8Array | null; afterHash: string }
export interface CohortRecoveryReceipt {
  _id: ObjectId;
  database: string;
  eventIds: string[];
  changes: Change[];
  /** Conservative full migration-scope guards catch newer references outside the selected events. */
  guards: { collection: string; documentsHash: string }[];
  actorId: string;
  reason: string;
  createdAt: Date;
  digest: string;
  recoveredAt?: Date;
  recoveryActor?: string;
  recoveryReason?: string;
}
function receiptDigest(receipt: Omit<CohortRecoveryReceipt, 'digest'>) {
  return hash(BSON.serialize({ ...receipt, changes: receipt.changes.map(change => ({ ...change, before: change.before ? Buffer.from(change.before) : null })) }));
}

/** Builds a narrow undo receipt from an operator-controlled before/after window.
 * No arbitrary snapshot restore: only selected events, revision-only attendees and history writes.
 * Receipt must be durably saved before ending the maintenance window.
 */
export function buildCohortRecoveryReceipt(before: MigrationBackup, after: MigrationBackup, eventIds: string[], actorId: string, reason: string): CohortRecoveryReceipt {
  verifyBackup(before); verifyBackup(after);
  if (before.database !== after.database || !actorId || !reason.trim() || !eventIds.length || eventIds.length > 2 || new Set(eventIds).size !== eventIds.length || eventIds.some(id => !/^[a-f\d]{24}$/i.test(id))) throw new Error('Invalid two-event recovery window');
  const changes: Change[] = [];
  const guards: CohortRecoveryReceipt['guards'] = [];
  for (const name of MIGRATION_BACKUP_COLLECTIONS) {
    const original = before.collections.find(entry => entry.name === name)!;
    const final = after.collections.find(entry => entry.name === name)!;
    // The audit receipt itself is intentionally written after this snapshot.
    if (name !== COHORT_RECOVERY) guards.push({ collection: name, documentsHash: hash(final.documents) });
    const originals = BSON.deserialize(Buffer.from(original.documents)).documents as Document[];
    const finals = BSON.deserialize(Buffer.from(final.documents)).documents as Document[];
    const byId = new Map(originals.map(doc => [String(doc._id), doc]));
    if (originals.some(doc => !finals.some(current => String(current._id) === String(doc._id)))) throw new Error('Deleted records block recovery receipt');
    for (const doc of finals) {
      const prior = byId.get(String(doc._id));
      if (prior && documentHash(prior) === documentHash(doc)) continue;
      if (!(doc._id instanceof ObjectId)) throw new Error('Unsupported changed reference');
      if (name === 'events') {
        if (!prior || !eventIds.includes(String(doc._id))) throw new Error('Event outside approved cohort changed');
        const { sessions: beforeSessions, attendeeIdentityRevision: beforeRevision, ...beforeRest } = prior;
        const { sessions: afterSessions, attendeeIdentityRevision: afterRevision, ...afterRest } = doc;
        void beforeRevision; void afterRevision;
        if (documentHash(beforeRest) !== documentHash(afterRest) || beforeSessions.length !== afterSessions.length) throw new Error('Event metrics/content changed during history migration');
        for (let i = 0; i < beforeSessions.length; i++) {
          const { _id: oldId, ...oldSession } = beforeSessions[i];
          const { _id: newId, ...newSession } = afterSessions[i];
          if (documentHash(oldSession) !== documentHash(newSession) || !(newId instanceof ObjectId) || oldId && String(oldId) !== String(newId)) throw new Error('Session content/reference changed outside mapping');
        }
      } else if (name === 'attendees') {
        if (!prior) throw new Error('New person not authorized by history migration');
        const { revision: oldRevision, ...oldPerson } = prior;
        const { revision: newRevision, ...newPerson } = doc;
        if (documentHash(oldPerson) !== documentHash(newPerson) || !Number.isInteger(newRevision) || newRevision < (oldRevision ?? 0)) throw new Error('Identity changes block history recovery');
      } else if (!(HISTORY_COLLECTIONS as readonly string[]).includes(name)) {
        throw new Error('Unrelated collection changed during recovery window');
      }
      changes.push({ collection: name, id: doc._id, before: prior ? BSON.serialize(prior) : null, afterHash: documentHash(doc) });
    }
  }
  const record = { _id: new ObjectId(), database: after.database, eventIds, changes, guards, actorId, reason: reason.trim(), createdAt: new Date() };
  return { ...record, digest: receiptDigest(record) };
}

/** Internal operator primitive, no web route/API-key authorization. Flag is an execution lock,
 * not human approval; explicit scoped user approval/maintenance window must precede its use.
 */
export async function saveCohortRecoveryReceipt(receipt: CohortRecoveryReceipt, db: Db) {
  const { digest, ...record } = receipt;
  if (receipt.database !== db.databaseName || digest !== receiptDigest(record)) throw new Error('Invalid recovery receipt');
  if (!db.databaseName.startsWith('attendee_rehearsal_') && process.env.ATTENDEE_COHORT_RECOVERY_APPROVED !== 'approved') throw new Error('Production recovery receipt storage not approved');
  await db.collection<CohortRecoveryReceipt>(COHORT_RECOVERY).insertOne(receipt);
}
export async function recoverCohort(receiptId: ObjectId, db: Db, actorId: string, reason: string) {
  if (!actorId || !reason.trim() || !db.databaseName.startsWith('attendee_rehearsal_') && process.env.ATTENDEE_COHORT_RECOVERY_APPROVED !== 'approved') throw new Error('Explicit production recovery approval/actor/reason required');
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const receipt = await db.collection<CohortRecoveryReceipt>(COHORT_RECOVERY).findOne({ _id: receiptId }, { session, promoteBuffers: true });
      if (!receipt || receipt.database !== db.databaseName) throw new Error('Missing recovery receipt');
      if (receipt.recoveredAt) return; // Audited idempotent retry; never repeats historical writes.
      const { digest, ...record } = receipt;
      if (digest !== receiptDigest(record)) throw new Error('Recovery receipt integrity failure');
      for (const guard of receipt.guards) {
        const current = await db.collection(guard.collection).find({}, { session }).sort({ _id: 1 }).toArray();
        if (hash(BSON.serialize({ documents: current })) !== guard.documentsHash) throw new Error('Newer writes/references block recovery; no changes made');
      }
      for (const change of receipt.changes) {
        const current = await db.collection(change.collection).findOne({ _id: change.id }, { session });
        if (!current || documentHash(current) !== change.afterHash) throw new Error('Changed recovery target');
        if (change.before) await db.collection(change.collection).replaceOne({ _id: change.id }, BSON.deserialize(Buffer.from(change.before)), { session });
        else await db.collection(change.collection).deleteOne({ _id: change.id }, { session });
      }
      await db.collection<CohortRecoveryReceipt>(COHORT_RECOVERY).updateOne({ _id: receiptId }, { $set: { recoveredAt: new Date(), recoveryActor: actorId, recoveryReason: reason.trim() } }, { session });
    });
  } finally { await session.endSession(); }
  return { recovered: true, scope: 'receipt-listed documents only', indexes: 'retained', audit: 'retained' };
}
