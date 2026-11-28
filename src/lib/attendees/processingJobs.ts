import { ObjectId } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { send } from '@vercel/queue';
import { getDb } from '@/lib/db';
import { syncEventBadges } from '@/lib/badgeSync';
import type { IEvent } from '@/server/models/event';
import type { IAttendeeProcessingJob } from '@/server/models/attendeeProcessingJob';
import { digest } from './projections';
import { applyApprovedHistoryEvent, getApprovedMigration } from './migration';

export const PROCESSING_JOBS = 'attendeeProcessingJobs';
export const PROCESSING_TOPIC = 'attendee-processing-v1';
const LEASE_MS = 360000; // Longer than the 300s function budget; no takeover of a live invocation.
const MAX_EVENTS = 200;
export class ProcessingJobError extends Error {
  constructor(public code: 'INVALID' | 'DISABLED' | 'BUSY' | 'DISPATCH' | 'NOT_FOUND', message: string) { super(message); }
}
export const processingEnabled = () => process.env.ATTENDEE_REFRESH_JOBS_ENABLED === 'true';
const requireEnabled = (kind: IAttendeeProcessingJob['kind']) => {
  if (!processingEnabled() || kind === 'history-backfill' && process.env.ATTENDEE_HISTORY_BACKFILL_ENABLED !== 'approved') {
    throw new ProcessingJobError('DISABLED', 'Background processing is disabled. Hosted verification and approved rollout are required before enablement.');
  }
};
const validId = (id: string) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
function validateRequest(requestKey: string, actorId: string) {
  if (typeof requestKey !== 'string' || !/^[a-zA-Z\d_-]{8,100}$/.test(requestKey) || !actorId) throw new ProcessingJobError('INVALID', 'Valid request key and actor required');
}
function message(job: IAttendeeProcessingJob) {
  return { version: 1, jobId: job._id.toHexString(), generation: job.generation, cursor: job.cursor };
}
async function dispatch(job: IAttendeeProcessingJob) {
  const db = await getDb();
  try {
    await send(PROCESSING_TOPIC, message(job), { idempotencyKey: `processing-${job._id}-${job.generation}-${job.cursor}`, retentionSeconds: 86400 });
    await db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS).updateOne({ _id: job._id, generation: job.generation, cursor: job.cursor, state: 'dispatching' },
      { $set: { state: 'queued', updatedAt: new Date() }, $unset: { error: '' } });
  } catch {
    await db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS).updateOne({ _id: job._id, generation: job.generation, cursor: job.cursor, state: 'dispatching' },
      { $set: { error: 'Queue acceptance unconfirmed. Retry dispatch; the same checkpoint is safe.', updatedAt: new Date() } });
    throw new ProcessingJobError('DISPATCH', 'Queue acceptance could not be confirmed; retry the same request or job.');
  }
}

/** No external work in the request. Snapshot bounded event IDs, dispatch a checkpoint reference. */
export async function enqueueProcessingJob(input: { requestKey: string; eventIds?: string[]; kind?: IAttendeeProcessingJob['kind']; migrationApprovalId?: string }, actorId: string) {
  const kind = input.kind ?? 'badge-refresh';
  if (!['badge-refresh', 'history-backfill'].includes(kind)) throw new ProcessingJobError('INVALID', 'Invalid processing kind');
  requireEnabled(kind); validateRequest(input.requestKey, actorId);
  if (kind === 'history-backfill') {
    if (!input.migrationApprovalId) throw new ProcessingJobError('INVALID', 'Reviewed migration approval required');
    const approval = await getApprovedMigration(input.migrationApprovalId);
    if (approval.actorId !== actorId || !input.eventIds || digest([...input.eventIds].sort()) !== digest(approval.manifest.events.map(item => item.eventId).sort())) throw new ProcessingJobError('INVALID', 'Migration actor/cohort differs from approval');
  }
  if (input.eventIds && (!Array.isArray(input.eventIds) || !input.eventIds.length || input.eventIds.length > MAX_EVENTS || input.eventIds.some(id => !validId(id)) || new Set(input.eventIds).size !== input.eventIds.length)) {
    throw new ProcessingJobError('INVALID', 'Select distinct valid events within the cohort limit');
  }
  const db = await getDb();
  const id = new ObjectId(digest({ actorId, requestKey: input.requestKey }).slice(0, 24));
  const requestDigest = digest({ kind, migrationApprovalId: input.migrationApprovalId, eventIds: input.eventIds ? [...input.eventIds].sort() : 'all' });
  let job = await db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS).findOne({ _id: id });
  if (!job) {
    const events = await db.collection<IEvent>('events').find(input.eventIds ? { _id: { $in: input.eventIds.map(id => new ObjectId(id)) } } : {},
      { projection: { _id: 1, 'report.attendees.totalBadges': 1 } }).sort({ _id: 1 }).limit(MAX_EVENTS + 1).toArray();
    if (events.length > MAX_EVENTS || input.eventIds && events.length !== input.eventIds.length) throw new ProcessingJobError('INVALID', 'Cohort exceeds limit or contains missing events');
    const now = new Date();
    const record: IAttendeeProcessingJob = { _id: id, actorId, requestDigest, kind, ...(input.migrationApprovalId ? { migrationApprovalId: input.migrationApprovalId } : {}), state: events.length ? 'dispatching' : 'complete',
      items: events.map(event => ({ eventId: event._id!.toHexString(), state: 'pending', attempts: 0, beforeBadges: event.report?.attendees?.totalBadges ?? 0 })),
      generation: 0, cursor: 0, cancelRequested: false, createdAt: now, updatedAt: now, ...(events.length ? {} : { finishedAt: now }) };
    await db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS).updateOne({ _id: id }, { $setOnInsert: record }, { upsert: true });
    job = (await db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS).findOne({ _id: id }))!;
  }
  if (job.requestDigest !== requestDigest) throw new ProcessingJobError('INVALID', 'Request key already used for a different scope');
  if (job.state === 'dispatching' || job.state === 'queued') await dispatch(job);
  return { id: id.toHexString(), state: (await db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS).findOne({ _id: id }))!.state };
}
export async function listProcessingJobs() {
  return (await getDb()).collection<IAttendeeProcessingJob>(PROCESSING_JOBS).find({}, { projection: { lease: 0, requestDigest: 0, actorId: 0 } }).sort({ createdAt: -1 }).limit(25).toArray();
}
export async function getProcessingJob(id: string) {
  if (!validId(id)) throw new ProcessingJobError('INVALID', 'Invalid job ID');
  return (await getDb()).collection<IAttendeeProcessingJob>(PROCESSING_JOBS).findOne({ _id: new ObjectId(id) }, { projection: { lease: 0, requestDigest: 0, actorId: 0 } });
}

/** Retry is a new generation; queued messages from previous generations cannot claim work. */
export async function controlProcessingJob(id: string, action: 'retry' | 'cancel') {
  if (!validId(id) || !['retry', 'cancel'].includes(action)) throw new ProcessingJobError('INVALID', 'Invalid job action');
  const db = await getDb(); const jobs = db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS);
  const session = db.client.startSession();
  let job: IAttendeeProcessingJob | null = null;
  try {
    await session.withTransaction(async () => {
      job = await jobs.findOne({ _id: new ObjectId(id) }, { session });
      if (!job) throw new ProcessingJobError('NOT_FOUND', 'Job not found');
      if (action === 'cancel') {
        if (['complete', 'cancelled'].includes(job.state)) return;
        const running = job.leaseUntil && job.leaseUntil > new Date();
        await jobs.updateOne({ _id: job._id }, { $set: { cancelRequested: true, updatedAt: new Date(), ...(running ? {} : {
          state: 'cancelled', finishedAt: new Date(), items: job.items.map(item => ['pending', 'running'].includes(item.state) ? { ...item, state: 'cancelled' as const } : item),
        }) } }, { session });
        return;
      }
      requireEnabled(job.kind);
      if (job.cancelRequested || job.state === 'cancelled') throw new ProcessingJobError('INVALID', 'Cancelled runs cannot be resumed; start a new reviewed run');
      if (job.leaseUntil && job.leaseUntil > new Date()) throw new ProcessingJobError('BUSY', 'Work still running; retry after lease expiry');
      if (job.state === 'complete') return;
      // Explicit retry gets a fresh dispatch generation even if transport exhausted deliveries.
      // Preserve successful items; reset attempts only for failed/crashed work.
      const restart = job.state === 'failed' || job.state === 'running';
      const items = job.items.map(item => restart && ['failed', 'running'].includes(item.state) ? { ...item, state: 'pending' as const, attempts: 0, error: undefined } : item);
      const cursor = items.findIndex(item => item.state === 'pending');
      if (cursor < 0) return;
      await jobs.updateOne({ _id: job._id }, { $set: { items, cursor, generation: job.generation + 1, state: 'dispatching', updatedAt: new Date() },
        $unset: { lease: '', leaseUntil: '', error: '', finishedAt: '' } }, { session });
    });
  } finally { await session.endSession(); }
  const current = await jobs.findOne({ _id: new ObjectId(id) });
  if (action === 'retry' && current?.state === 'dispatching') await dispatch(current);
  return getProcessingJob(id);
}

type Work = (eventId: string, beforePersist: () => Promise<void>) => Promise<import('@/lib/badgeSync').BadgeSyncResult | null | void>;
const defaultWork = (job: IAttendeeProcessingJob): Work => job.kind === 'badge-refresh'
  ? (eventId, beforePersist) => syncEventBadges(eventId, { strict: true, beforePersist })
  : async (eventId, beforePersist) => { await beforePersist(); await applyApprovedHistoryEvent(job.migrationApprovalId!, eventId); };

/** One event per invocation. Publish next checkpoint BEFORE acknowledging this delivery. */
export async function processProcessingMessage(payload: unknown, work?: Work) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ProcessingJobError('INVALID', 'Invalid queue payload');
  const msg = payload as Record<string, unknown>;
  if (Object.keys(msg).length !== 4 || msg.version !== 1 || !validId(msg.jobId as string) || !Number.isInteger(msg.generation) || !Number.isInteger(msg.cursor) || (msg.cursor as number) < 0 || (msg.generation as number) < 0) throw new ProcessingJobError('INVALID', 'Invalid queue schema');
  const db = await getDb(); const jobs = db.collection<IAttendeeProcessingJob>(PROCESSING_JOBS);
  const id = new ObjectId(msg.jobId as string); const lease = randomUUID();
  let job = await jobs.findOne({ _id: id });
  if (!job || msg.generation !== job.generation || ['complete', 'cancelled', 'failed'].includes(job.state)) return;
  requireEnabled(job.kind);
  // A crash after committing a checkpoint but before publish is repaired by redelivery.
  if (msg.cursor !== job.cursor) { if ((msg.cursor as number) < job.cursor && job.state === 'dispatching') await dispatch(job); return; }
  if (job.cancelRequested) { await controlProcessingJob(id.toHexString(), 'cancel'); return; }
  const session = db.client.startSession(); let claimed = false;
  try {
    await session.withTransaction(async () => {
      claimed = false;
      job = await jobs.findOne({ _id: id }, { session });
      if (!job || job.generation !== msg.generation || job.cursor !== msg.cursor || job.cancelRequested || ['complete', 'failed', 'cancelled'].includes(job.state)) return;
      if (job.leaseUntil && job.leaseUntil > new Date()) throw new ProcessingJobError('BUSY', 'Job has an active lease');
      // Global fencing also prevents separate refresh runs from writing the same event concurrently.
      const locks = db.collection<{ _id: string; lease?: string; leaseUntil?: Date }>('attendeeProcessingLocks');
      await locks.updateOne({ _id: 'worker' }, { $setOnInsert: { leaseUntil: new Date(0) } }, { upsert: true, session });
      const lock = await locks.updateOne({ _id: 'worker', leaseUntil: { $lte: new Date() } }, { $set: { lease, leaseUntil: new Date(Date.now() + LEASE_MS) } }, { session });
      if (!lock.modifiedCount) throw new ProcessingJobError('BUSY', 'Another processing event is running');
      const item = job.items[job.cursor];
      if (!item || item.attempts >= 3) {
        await jobs.updateOne({ _id: id }, { $set: { state: 'failed', error: 'Crash retry limit reached; retry remaining work explicitly', updatedAt: new Date(),
          ...(item ? { [`items.${job.cursor}.state`]: 'failed', [`items.${job.cursor}.error`]: 'Crash retry limit reached' } : {}) } }, { session });
        await locks.updateOne({ _id: 'worker', lease }, { $set: { leaseUntil: new Date(0) } }, { session }); return;
      }
      await jobs.updateOne({ _id: id }, { $set: { state: 'running', lease, leaseUntil: new Date(Date.now() + LEASE_MS), updatedAt: new Date(), [`items.${job.cursor}.state`]: 'running' },
        $inc: { [`items.${job.cursor}.attempts`]: 1 } }, { session });
      claimed = true;
    });
  } finally { await session.endSession(); }
  if (!claimed || !job) return;
  const currentJob: IAttendeeProcessingJob = job;
  const beforePersist = async () => {
    requireEnabled(currentJob.kind);
    const current = await jobs.findOne({ _id: id, lease, leaseUntil: { $gt: new Date() }, cancelRequested: false });
    if (!current) throw new ProcessingJobError('BUSY', 'Work cancelled or lease lost');
  };
  let result: Awaited<ReturnType<Work>>; let failed = false;
  try { result = await (work ?? defaultWork(currentJob))(currentJob.items[currentJob.cursor].eventId, beforePersist); }
  catch { failed = true; } // Never store provider/DB errors which may contain private data.
  const finishSession = db.client.startSession();
  let retry = false;
  try {
    await finishSession.withTransaction(async () => {
      const current = await jobs.findOne({ _id: id, lease }, { session: finishSession });
      if (!current) throw new ProcessingJobError('BUSY', 'Lease lost before checkpoint');
      const item = current.items[current.cursor];
      retry = failed && item.attempts < 3 && !current.cancelRequested;
      const state = retry ? 'pending' : failed ? 'failed' : result === null ? 'skipped' : 'complete';
      const items = current.items.map((entry, index) => index === current.cursor ? { ...entry, state: state as typeof entry.state,
        ...(failed ? { error: 'Event work failed or was interrupted. Retry is safe; inspect source/projection readiness.' } : { error: undefined }),
        ...(result ? { result } : {}), ...(retry ? {} : { finishedAt: new Date() }) } : entry);
      const next = retry ? current.cursor : items.findIndex(entry => entry.state === 'pending');
      const cancelled = current.cancelRequested;
      const complete = next < 0;
      await jobs.updateOne({ _id: id, lease }, { $set: { items: cancelled ? items.map(entry => entry.state === 'pending' ? { ...entry, state: 'cancelled' } : entry) : items,
        state: cancelled ? 'cancelled' : complete ? items.some(entry => entry.state === 'failed') ? 'failed' : 'complete' : 'dispatching',
        cursor: next < 0 ? items.length : next, updatedAt: new Date(), ...(cancelled || complete ? { finishedAt: new Date() } : {}) },
        $unset: { lease: '', leaseUntil: '', error: '' } }, { session: finishSession });
      await db.collection<{ _id: string; lease?: string; leaseUntil?: Date }>('attendeeProcessingLocks').updateOne({ _id: 'worker', lease }, { $set: { leaseUntil: new Date(0) }, $unset: { lease: '' } }, { session: finishSession });
    });
  } finally { await finishSession.endSession(); }
  if (retry) throw new ProcessingJobError('BUSY', 'Event failed; bounded queue retry required');
  const nextJob = await jobs.findOne({ _id: id });
  if (nextJob?.state === 'dispatching') await dispatch(nextJob);
}
