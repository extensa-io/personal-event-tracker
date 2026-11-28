import { BSON, ObjectId, type Db } from 'mongodb';
import { getDb } from '@/lib/db';
import type { IEvent } from '@/server/models/event';
import type { IAttendee } from '@/server/models/attendee';
import type { IEarnedBadgeSource } from '@/server/models/attendeeHistory';
import type { EventHistoryProjection } from './projections';
import { HISTORY_COLLECTIONS, ingestEventHistory, getCanonicalEventComparison } from '@/server/repositories/attendeeHistoryRepository';
import { canonicalResolver, digest, emailKey, identityDigest } from './projections';
import { planSessionReferences, applySessionReferences, type SessionReferencePlan } from './sessionReferences';

export const MIGRATION_BACKUP_COLLECTIONS = ['attendees', 'events', 'enablementPlans', 'attendeeIdentityChanges', ...HISTORY_COLLECTIONS,
  'attendeeIdentityDenials', 'attendeeSourceIdentityDecisions', 'attendeeIdentityReviews', 'attendeeSourceIdentityPreviews', 'attendeeMigrationRecoveryReceipts', 'attendeeMigrationApprovals', 'attendeeProcessingJobs', 'attendeeProcessingLocks'] as const;
export interface MigrationBackup {
  version: 1;
  database: string;
  capturedAt: Date;
  collections: { name: string; documents: Uint8Array; indexes: Uint8Array }[];
  digest: string;
}
export interface MigrationManifest {
  version: 1;
  backupDigest: string;
  identityDigest: string;
  events: { eventId: string; eventDigest: string; sourceDigest: string; sources: IEarnedBadgeSource[]; sessionReferences: SessionReferencePlan;
    /** Explicit permission to retain exactly this issue snapshot, not resolve it. */
    retainedQuarantine?: { issuesDigest: string; observationCount: number; reason: string } }[];
  blockers: string[];
  digest: string;
}
const backupHash = (backup: Omit<MigrationBackup, 'digest'>) => digest({ ...backup, collections: backup.collections.map(entry => ({ name: entry.name,
  documents: Buffer.from(entry.documents).toString('base64'), indexes: Buffer.from(entry.indexes).toString('base64') })) });

/** Explicit read-only logical export. Contains private evidence; never expose through public routes.
 * Requires a maintenance write freeze + independent point-in-time backup for production approval.
 */
export async function captureMigrationBackup(db: Db): Promise<MigrationBackup> {
  const collections: MigrationBackup['collections'] = [];
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      collections.length = 0;
      for (const name of MIGRATION_BACKUP_COLLECTIONS) {
        const documents = await db.collection(name).find({}, { session }).sort({ _id: 1 }).toArray();
        const exists = await db.listCollections({ name }).hasNext();
        const indexes = exists ? await db.collection(name).indexes() : [];
        collections.push({ name, documents: BSON.serialize({ documents }), indexes: BSON.serialize({ indexes }) });
      }
    }, { readConcern: { level: 'snapshot' } });
  } finally { await session.endSession(); }
  const record = { version: 1 as const, database: db.databaseName, capturedAt: new Date(), collections };
  return { ...record, digest: backupHash(record) };
}
export function verifyBackup(backup: MigrationBackup) {
  const { digest: expected, ...record } = backup;
  if (backup.version !== 1 || backupHash(record) !== expected || MIGRATION_BACKUP_COLLECTIONS.some(name => !backup.collections.some(entry => entry.name === name))) throw new Error('Backup integrity check failed');
}

/** Restores ONLY an empty, separately named rehearsal database. Never an in-place production rollback. */
export async function restoreMigrationRehearsal(backup: MigrationBackup, target: Db) {
  verifyBackup(backup);
  if (!target.databaseName.startsWith('attendee_rehearsal_') || target.databaseName === backup.database || (await target.listCollections().toArray()).length) throw new Error('Restore requires a separate empty attendee_rehearsal_ database');
  for (const entry of backup.collections) {
    const documents = BSON.deserialize(Buffer.from(entry.documents)).documents;
    await target.createCollection(entry.name);
    if (documents.length) await target.collection(entry.name).insertMany(documents);
    const indexes = BSON.deserialize(Buffer.from(entry.indexes)).indexes;
    for (const index of indexes) {
      if (index.name === '_id_') continue;
      await target.collection(entry.name).createIndex(index.key, { name: index.name, ...(index.unique ? { unique: true } : {}),
        ...(index.sparse ? { sparse: true } : {}), ...(index.partialFilterExpression ? { partialFilterExpression: index.partialFilterExpression } : {}),
        ...(index.expireAfterSeconds !== undefined ? { expireAfterSeconds: index.expireAfterSeconds } : {}) });
    }
  }
}

/** Immutable preflight inputs. The caller fetches earned-only provider records outside any transaction. */
export async function createMigrationManifest(backup: MigrationBackup, sourcesByEvent: Map<string, IEarnedBadgeSource[]>): Promise<MigrationManifest> {
  verifyBackup(backup);
  const events = BSON.deserialize(Buffer.from(backup.collections.find(entry => entry.name === 'events')!.documents)).documents as IEvent[];
  const people = BSON.deserialize(Buffer.from(backup.collections.find(entry => entry.name === 'attendees')!.documents)).documents as IAttendee[];
  const blockers: string[] = [];
  const resolve = canonicalResolver(people);
  const owners = new Map<string, Set<string>>();
  for (const person of people) {
    try { resolve(person._id!); } catch { blockers.push('Invalid canonical redirect'); }
    if (person.status === 'merged') continue;
    for (const alias of person.emails ?? []) {
      const key = emailKey(alias); if (!key) continue;
      owners.set(key, new Set([...(owners.get(key) ?? []), person._id!.toHexString()]));
    }
  }
  if ([...owners.values()].some(ids => ids.size > 1)) blockers.push('Exact-email ownership collisions require separately reviewed reconciliation before history apply');
  const selected: MigrationManifest['events'] = [];
  for (const [eventId, sources] of sourcesByEvent) {
    const event = events.find(row => row._id!.toHexString() === eventId);
    if (!event) throw new Error('Selected event is absent from backup');
    if (sources.some(source => source.passed !== true || !source.sourceId || !source.templateId)) blockers.push(`Event ${eventId}: invalid earned predicate/source/template key`);
    const keys = new Map<string, string>();
    for (const source of sources) {
      const hash = digest(source);
      if (keys.has(source.sourceId) && keys.get(source.sourceId) !== hash) blockers.push(`Event ${eventId}: conflicting immutable source key`);
      keys.set(source.sourceId, hash);
    }
    for (const row of event.eventAttendees ?? []) { try { resolve(row.attendeeId); } catch { blockers.push(`Event ${eventId}: dangling roster reference`); } }
    const sessionReferences = planSessionReferences(event);
    selected.push({ eventId, eventDigest: sessionReferences.mappedDigest, sourceDigest: digest(sources), sources, sessionReferences });
  }
  if (!selected.length || selected.length > 200) throw new Error('Select 1–200 events');
  const record = { version: 1 as const, backupDigest: backup.digest, identityDigest: identityDigest(people), events: selected.sort((a, b) => a.eventId.localeCompare(b.eventId)), blockers: [...new Set(blockers)] };
  return { ...record, digest: digest(record) };
}

/** Real ingestion against restored private fixtures. Original database is never mutated. */
export async function rehearseMigration(manifest: MigrationManifest, target: Db, onProgress?: (completed: number, total: number, elapsedMs: number, state: string) => void) {
  const { digest: expected, ...record } = manifest;
  if (digest(record) !== expected || !target.databaseName.startsWith('attendee_rehearsal_')) throw new Error('Invalid manifest or rehearsal database');
  const results = [];
  for (const item of manifest.events) {
    const started = Date.now();
    try {
      await applySessionReferences(item.sessionReferences, target);
      await ingestEventHistory(new ObjectId(item.eventId), item.sources, item.eventDigest, target);
      const comparison = await getCanonicalEventComparison(new ObjectId(item.eventId), undefined, target);
      results.push({ eventId: item.eventId, state: comparison?.state, comparison: comparison?.comparison, issues: comparison?.issues,
        metrics: comparison?.metrics, sourceCounts: comparison?.sourceCounts });
    } catch {
      results.push({ eventId: item.eventId, state: 'failed', error: 'Ingestion safeguard refused input; investigate private evidence in rehearsal.' });
    }
    onProgress?.(results.length, manifest.events.length, Date.now() - started, results.at(-1)?.state ?? 'missing');
  }
  return { manifestDigest: manifest.digest, blockers: manifest.blockers, results,
    requiresReview: manifest.blockers.length > 0 || results.some(result => result.state !== 'ready' || result.comparison?.some(metric => metric.delta !== 0)) };
}

/** Bind ONLY event-decision quarantine from a reviewed rehearsal to immutable migration input.
 * Caller approval authorizes retention, never identity resolution, clean readiness or metric cutover.
 */
export function retainReviewedEventQuarantine(manifest: MigrationManifest, projection: EventHistoryProjection, reason: string): MigrationManifest {
  const { digest: expected, ...record } = manifest;
  if (digest(record) !== expected || manifest.blockers.length || !reason.trim() || reason.length > 500) throw new Error('Valid unblocked manifest and quarantine reason required');
  const item = manifest.events.find(event => event.eventId === projection.eventId);
  if (!item || projection.state !== 'issues' || !projection.issues.length || projection.issues.some(issue => issue.code !== 'unresolved-event-decision')) throw new Error('Only explicit unresolved event-decision quarantine can be retained');
  const sourceIds = new Set(item.sources.map(source => source.sourceId));
  if (projection.issues.some(issue => !sourceIds.has(issue.sourceId))) throw new Error('Quarantine outside approved source scope');
  const events = manifest.events.map(event => event.eventId === projection.eventId ? { ...event,
    retainedQuarantine: { issuesDigest: digest(projection.issues), observationCount: projection.issues.length, reason: reason.trim() } } : event);
  const updated = { ...record, events };
  return { ...updated, digest: digest(updated) };
}

/** Issues remain visible and prevent cutover even when retention was explicitly approved. */
export function verifyMigrationProjection(item: MigrationManifest['events'][number], projection: EventHistoryProjection | null) {
  if (!projection || projection.eventId !== item.eventId) throw new Error('Missing migration projection');
  if (item.retainedQuarantine) {
    if (projection.state !== 'issues' || projection.issues.length !== item.retainedQuarantine.observationCount ||
      projection.issues.some(issue => issue.code !== 'unresolved-event-decision') || digest(projection.issues) !== item.retainedQuarantine.issuesDigest) {
      throw new Error('Retained quarantine changed; new review required');
    }
    return { historyIngested: true, quarantineRetained: true, readyForCutover: false };
  }
  if (projection.state !== 'ready') throw new Error('Migration projection requires review');
  return { historyIngested: true, quarantineRetained: false, readyForCutover: true };
}

interface ApprovedMigration {
  _id: ObjectId;
  manifest: MigrationManifest;
  actorId: string;
  reason: string;
  backupReceipt: string;
  approvedAt: Date;
}
export const MIGRATION_APPROVALS = 'attendeeMigrationApprovals';

/** Internal admin workflow only; no editor/API-key route. Receipt means restored backup was reviewed.
 * Setting a flag is not approval. Caller must supply the actual reviewed manifest + approval record.
 */
export async function approveMigrationManifest(manifest: MigrationManifest, actorId: string, reason: string, backupReceipt: string) {
  if (process.env.ATTENDEE_HISTORY_BACKFILL_ENABLED !== 'approved' || !actorId || !reason.trim() || !backupReceipt.trim()) throw new Error('Explicit migration approval and backup recovery receipt required');
  const { digest: expected, ...record } = manifest;
  if (digest(record) !== expected || manifest.blockers.length) throw new Error('Manifest invalid or blocked');
  const id = new ObjectId();
  await (await getDb()).collection<ApprovedMigration>(MIGRATION_APPROVALS).insertOne({ _id: id, manifest, actorId, reason, backupReceipt, approvedAt: new Date() });
  return id.toHexString();
}
export async function getApprovedMigration(id: string) {
  if (!/^[a-f\d]{24}$/i.test(id)) throw new Error('Invalid migration approval ID');
  const approval = await (await getDb()).collection<ApprovedMigration>(MIGRATION_APPROVALS).findOne({ _id: new ObjectId(id) });
  if (!approval) throw new Error('Migration approval missing');
  return approval;
}
export async function applyApprovedHistoryEvent(approvalId: string, eventId: string) {
  if (process.env.ATTENDEE_HISTORY_BACKFILL_ENABLED !== 'approved') throw new Error('History migration disabled');
  const approval = await getApprovedMigration(approvalId);
  const item = approval.manifest.events.find(item => item.eventId === eventId);
  if (!item) throw new Error('Event not in approved migration cohort');
  const db = await getDb();
  for (const [name, key] of [
    ['attendeeIdentities', { sourceKey: 1 }], ['badgeDeliveries', { sourceKey: 1 }],
    ['attendeeParticipations', { eventId: 1, attendeeId: 1 }], ['attendeeAchievements', { attendeeId: 1, definitionKey: 1 }],
  ] as const) {
    const exists = await db.listCollections({ name }).hasNext();
    const indexes = exists ? await db.collection(name).indexes() : [];
    if (!indexes.some(index => index.unique && digest(index.key) === digest(key))) throw new Error('Reviewed unique history indexes required before production apply');
  }
  const people = await db.collection<IAttendee>('attendees').find().toArray();
  if (identityDigest(people) !== approval.manifest.identityDigest) throw new Error('Identity ownership changed after approval');
  // Sources are the immutable reviewed snapshot; re-read of provider is a new manifest, never blind retry.
  await applySessionReferences(item.sessionReferences, db);
  await ingestEventHistory(new ObjectId(eventId), item.sources, item.eventDigest);
  const comparison = await getCanonicalEventComparison(new ObjectId(eventId));
  return verifyMigrationProjection(item, comparison);
}
