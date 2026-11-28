import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { send } from '@vercel/queue';
import { getDb } from '@/lib/db';
import { enqueueProcessingJob, getProcessingJob, controlProcessingJob, processProcessingMessage, PROCESSING_JOBS } from '@/lib/attendees/processingJobs';
vi.mock('@vercel/queue', () => ({ send: vi.fn() }));
beforeEach(() => {
  vi.stubEnv('ATTENDEE_REFRESH_JOBS_ENABLED', 'true'); vi.stubEnv('ATTENDEE_HISTORY_BACKFILL_ENABLED', '');
  vi.mocked(send).mockReset(); vi.mocked(send).mockResolvedValue({ messageId: 'fixture' } as never);
});
const outcome = { totalBadges: 5, badgedUsersCount: 5, badgedAttendees: 3, badgesByAttendees: 3, possibleMatchCount: 0, unlinkedEarnerCount: 2 };
async function enqueue(count = 2) {
  await (await getDb()).collection('events').insertMany(Array.from({ length: count }, () => ({ _id: new ObjectId(), name: 'Synthetic event' })));
  return enqueueProcessingJob({ requestKey: 'fixture-request' }, 'fixture-actor');
}
async function process(id: string, work = vi.fn(async () => outcome)) {
  const job = (await getProcessingJob(id))!;
  await processProcessingMessage({ version: 1, jobId: id, generation: job.generation, cursor: job.cursor }, work);
}
describe('Durable bounded event processing', () => {
  it('defaults disabled, rejects malformed scopes and history enablement', async () => {
    vi.stubEnv('ATTENDEE_REFRESH_JOBS_ENABLED', ''); await expect(enqueue()).rejects.toThrow('disabled');
    vi.stubEnv('ATTENDEE_REFRESH_JOBS_ENABLED', 'true');
    await expect(enqueueProcessingJob({ requestKey: 'fixture-key', eventIds: ['bad'] }, 'actor')).rejects.toThrow('valid events');
    await expect(enqueueProcessingJob({ requestKey: 'fixture-key', kind: 'history-backfill' }, 'actor')).rejects.toThrow('disabled');
    expect(send).not.toHaveBeenCalled();
  });
  it('enqueues opaque checkpoints, processes one event and completes the cascade before counting success', async () => {
    const job = await enqueue();
    expect(send).toHaveBeenCalledWith('attendee-processing-v1', { version: 1, jobId: job.id, generation: 0, cursor: 0 }, expect.anything());
    const work = vi.fn(async () => outcome); await process(job.id, work);
    expect(work).toHaveBeenCalledTimes(1);
    expect((await getProcessingJob(job.id))?.items.map(item => item.state)).toEqual(['complete', 'pending']);
    await process(job.id, work);
    expect((await getProcessingJob(job.id))?.state).toBe('complete');
    await processProcessingMessage({ version: 1, jobId: job.id, generation: 0, cursor: 0 }, work);
    expect(work).toHaveBeenCalledTimes(2);
  });
  it('preserves request idempotency and refuses scope reuse', async () => {
    const job = await enqueue(1);
    expect((await enqueueProcessingJob({ requestKey: 'fixture-request' }, 'fixture-actor')).id).toBe(job.id);
    await expect(enqueueProcessingJob({ requestKey: 'fixture-request', eventIds: [(await getProcessingJob(job.id))!.items[0].eventId] }, 'fixture-actor')).rejects.toThrow('different scope');
  });
  it('repairs ambiguous dispatch without inventing queued status', async () => {
    vi.mocked(send).mockRejectedValueOnce(new Error('secret'));
    await expect(enqueue(1)).rejects.toThrow('could not be confirmed');
    const record = (await (await getDb()).collection(PROCESSING_JOBS).findOne({}))!;
    expect(record.state).toBe('dispatching'); expect(record.error).not.toContain('secret');
    await controlProcessingJob(record._id.toHexString(), 'retry');
    expect((await getProcessingJob(record._id.toHexString()))?.state).toBe('queued');
  });
  it('does not overwrite an early consumer acknowledgement', async () => {
    vi.mocked(send).mockImplementationOnce(async (_topic, message) => {
      await processProcessingMessage(message, async () => outcome); return { messageId: 'early' } as never;
    });
    const job = await enqueue(1); expect(job.state).toBe('complete');
  });
  it('marks provider/cascade failures, retries boundedly and explicitly retries only failures', async () => {
    const job = await enqueue(2); const fail = vi.fn(async () => { throw new Error('private secret'); });
    await expect(process(job.id, fail)).rejects.toThrow('bounded queue retry');
    await expect(process(job.id, fail)).rejects.toThrow('bounded queue retry');
    await process(job.id, fail);
    await process(job.id);
    let state = (await getProcessingJob(job.id))!;
    expect(state.state).toBe('failed'); expect(state.items[0].attempts).toBe(3); expect(state.items[0].error).not.toContain('secret');
    await controlProcessingJob(job.id, 'retry');
    state = (await getProcessingJob(job.id))!;
    expect(state.generation).toBe(1); expect(state.items[1].state).toBe('complete');
    const work = vi.fn(async () => outcome);
    await processProcessingMessage({ version: 1, jobId: job.id, generation: 0, cursor: 0 }, work);
    expect(work).not.toHaveBeenCalled(); await process(job.id, work);
    expect((await getProcessingJob(job.id))?.state).toBe('complete'); expect(work).toHaveBeenCalledTimes(1);
  });
  it('skips only genuine no-link result and handles empty cohorts', async () => {
    const job = await enqueue(1);
    await processProcessingMessage({ version: 1, jobId: job.id, generation: 0, cursor: 0 }, async () => null);
    expect((await getProcessingJob(job.id))?.items[0].state).toBe('skipped');
  });
  it('recovers stale leases and refuses active takeover', async () => {
    const job = await enqueue(1); const db = await getDb();
    await db.collection(PROCESSING_JOBS).updateOne({ _id: new ObjectId(job.id) }, { $set: { state: 'running', lease: 'crashed', leaseUntil: new Date(Date.now() + 10000), 'items.0.attempts': 1 } });
    await expect(process(job.id)).rejects.toThrow('active lease');
    await db.collection(PROCESSING_JOBS).updateOne({ _id: new ObjectId(job.id) }, { $set: { leaseUntil: new Date(0) } });
    await process(job.id); expect((await getProcessingJob(job.id))?.items[0].attempts).toBe(2);
  });
  it('bounds crashed attempts and allows reviewed retry', async () => {
    const job = await enqueue(1); const db = await getDb();
    await db.collection(PROCESSING_JOBS).updateOne({ _id: new ObjectId(job.id) }, { $set: { state: 'running', leaseUntil: new Date(0), 'items.0.state': 'running', 'items.0.attempts': 3 } });
    await process(job.id); expect((await getProcessingJob(job.id))?.state).toBe('failed');
    await controlProcessingJob(job.id, 'retry'); await process(job.id); expect((await getProcessingJob(job.id))?.state).toBe('complete');
  });
  it('repairs crash after checkpoint commit before publishing continuation', async () => {
    const job = await enqueue(2);
    vi.mocked(send).mockRejectedValueOnce(new Error('transport failure'));
    await expect(process(job.id)).rejects.toThrow('could not be confirmed');
    const work = vi.fn(async () => outcome);
    await processProcessingMessage({ version: 1, jobId: job.id, generation: 0, cursor: 0 }, work);
    expect(work).not.toHaveBeenCalled(); expect((await getProcessingJob(job.id))?.state).toBe('queued');
    await process(job.id); expect((await getProcessingJob(job.id))?.state).toBe('complete');
  });
  it('cancels pending work without undoing a completed event and refuses resume', async () => {
    const job = await enqueue(2); await process(job.id); await controlProcessingJob(job.id, 'cancel');
    expect((await getProcessingJob(job.id))?.items.map(item => item.state)).toEqual(['complete', 'cancelled']);
    await expect(controlProcessingJob(job.id, 'retry')).rejects.toThrow('cannot be resumed');
    const work = vi.fn(async () => outcome); await process(job.id, work); expect(work).not.toHaveBeenCalled();
  });
  it('cancellation during work prevents persistence but records completion truthfully if already written', async () => {
    const job = await enqueue(2);
    await processProcessingMessage({ version: 1, jobId: job.id, generation: 0, cursor: 0 }, async (_id, beforePersist) => {
      await controlProcessingJob(job.id, 'cancel'); await beforePersist(); return outcome;
    });
    expect((await getProcessingJob(job.id))?.state).toBe('cancelled');
    expect((await getProcessingJob(job.id))?.items.map(item => item.state)).toEqual(['failed', 'cancelled']);
  });
  it('runs a full bounded cohort without losing events and preserves terminal idempotency', async () => {
    const job = await enqueue(40); const work = vi.fn(async () => outcome);
    for (let i = 0; i < 40; i++) await process(job.id, work);
    const state = (await getProcessingJob(job.id))!;
    expect(state.state).toBe('complete'); expect(state.items.every(item => item.state === 'complete' && item.attempts === 1)).toBe(true);
    await process(job.id, work); expect(work).toHaveBeenCalledTimes(40);
  });
  it('serializes competing job invocations under the global worker lease', async () => {
    const job = await enqueue(1);
    await (await getDb()).collection('attendeeProcessingLocks').insertOne({ _id: 'worker' as never, lease: 'another-worker', leaseUntil: new Date(Date.now() + 60000) });
    const work = vi.fn(async () => outcome);
    await expect(process(job.id, work)).rejects.toThrow('Another processing'); expect(work).not.toHaveBeenCalled();
  });
  it('empty database creates a truthful completed zero-event run', async () => {
    const job = await enqueueProcessingJob({ requestKey: 'empty-fixture' }, 'actor');
    expect(job.state).toBe('complete'); expect((await getProcessingJob(job.id))?.items).toEqual([]); expect(send).not.toHaveBeenCalled();
  });
  it('refuses forged payloads before touching work', async () => {
    const work = vi.fn(); await expect(processProcessingMessage({ version: 1, jobId: 'bad', generation: 0, cursor: 0 }, work)).rejects.toThrow('schema');
    expect(work).not.toHaveBeenCalled();
  });
});
