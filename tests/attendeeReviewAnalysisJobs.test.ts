import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/lib/db';
import { send } from '@vercel/queue';
import { ANALYSIS_JOBS, ANALYSIS_TOPIC, enqueueReviewAnalysis, getReviewAnalysisJob, processReviewAnalysisMessage, rejectReviewAnalysisSuggestion } from '@/lib/attendees/reviewAnalysisJobs';
import type { ReviewAnalysisInput } from '@/lib/attendees/reviewAnalysis';
vi.mock('@vercel/queue', () => ({ send: vi.fn() }));
beforeEach(() => {
  vi.stubEnv('ATTENDEE_REVIEW_AI_ENABLED', 'true');
  vi.stubEnv('ATTENDEE_REVIEW_AI_PRIVATE_EVIDENCE', '');
  vi.mocked(send).mockReset();
  vi.mocked(send).mockResolvedValue({ messageId: 'synthetic-message' } as never);
});
const compare = vi.fn(async (input: ReviewAnalysisInput) => [...new Set(input.evidence.map(item => item.candidate).filter(candidate => candidate !== 'source'))].map(candidate => ({
  candidate, decision: 'insufficient-evidence' as const, confidence: 'low' as const, rationale: 'Common name and alternate domain do not prove identity.',
  evidenceIds: [input.evidence.find(item => item.candidate === candidate)!.id], contradictionIds: [],
})));
async function enqueue(requestKey = 'synthetic-request', actor = 'tester') { return enqueueReviewAnalysis({ requestKey, synthetic: true }, actor); }
async function process(id: string) { return processReviewAnalysisMessage({ version: 1, jobId: id }, compare); }
describe('Queue-backed advisory analysis', () => {
  it('defaults disabled and refuses unapproved private evidence', async () => {
    vi.stubEnv('ATTENDEE_REVIEW_AI_ENABLED', '');
    await expect(enqueue()).rejects.toThrow('disabled');
    vi.stubEnv('ATTENDEE_REVIEW_AI_ENABLED', 'true');
    await expect(enqueueReviewAnalysis({ requestKey: 'private-request', key: 'case', fingerprint: 'x' }, 'tester')).rejects.toThrow('not been approved');
    expect(send).not.toHaveBeenCalled();
  });
  it('blocks private processing without physical retention indexes even with approval flag', async () => {
    vi.stubEnv('ATTENDEE_REVIEW_AI_PRIVATE_EVIDENCE', 'approved');
    await expect(enqueueReviewAnalysis({ requestKey: 'retention-required', key: 'case', fingerprint: 'a'.repeat(64) }, 'tester')).rejects.toThrow('retention indexes');
    expect(send).not.toHaveBeenCalled();
  });
  it('dispatches opaque references only and completes without touching identity/events/plans', async () => {
    const job = await enqueue();
    expect(send).toHaveBeenCalledWith(ANALYSIS_TOPIC, { version: 1, jobId: job.id }, expect.objectContaining({ idempotencyKey: `analysis-${job.id}`, retentionSeconds: 3600 }));
    expect(JSON.stringify(vi.mocked(send).mock.calls)).not.toContain('Rivera');
    await process(job.id);
    const result = await getReviewAnalysisJob(job.id);
    expect(result?.state).toBe('complete');
    expect(result?.suggestions?.[0].decision).toBe('insufficient-evidence');
    expect(result?.promptVersion).toBeTruthy();
    const db = await getDb();
    for (const collection of ['attendees', 'events', 'enablementPlans', 'attendeeIdentityChanges']) expect(await db.collection(collection).countDocuments()).toBe(0);
  });
  it('maps candidates and records durable rejection without applying the suggestion', async () => {
    const job = await enqueue(); await process(job.id);
    expect((await getReviewAnalysisJob(job.id))?.candidates?.[0].name).toBe('Synthetic Alex Rivera');
    await rejectReviewAnalysisSuggestion(job.id, 'c1', 'Name evidence insufficient', 'reviewer');
    await rejectReviewAnalysisSuggestion(job.id, 'c1', 'Name evidence insufficient', 'reviewer');
    expect((await getReviewAnalysisJob(job.id))?.feedback).toHaveLength(1);
    expect(await (await getDb()).collection('attendeeIdentityChanges').countDocuments()).toBe(0);
    await expect(rejectReviewAnalysisSuggestion(job.id, 'c2', 'Invented candidate', 'reviewer')).rejects.toThrow();
  });
  it('is idempotent on completed duplicate delivery and stable request keys', async () => {
    compare.mockClear();
    const job = await enqueue();
    await process(job.id); await process(job.id);
    expect(compare).toHaveBeenCalledTimes(1);
    expect((await enqueue()).id).toBe(job.id);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('reports dispatch failure truthfully and retries the same reference', async () => {
    vi.mocked(send).mockRejectedValueOnce(new Error('private provider secret'));
    await expect(enqueue()).rejects.toThrow('could not be confirmed');
    const record = await (await getDb()).collection(ANALYSIS_JOBS).findOne({});
    expect(record!.state).toBe('failed');
    expect(record!.error).not.toContain('secret');
    const job = await enqueue();
    expect(job.id).toBe(record!._id.toHexString());
    await process(job.id);
    expect((await getReviewAnalysisJob(job.id))?.state).toBe('complete');
  });
  it('handles delivery before send acknowledgement without overwriting completion', async () => {
    vi.mocked(send).mockImplementationOnce(async (_topic, message) => {
      await process((message as { jobId: string }).jobId);
      return { messageId: 'early-message' } as never;
    });
    const job = await enqueue();
    expect((await getReviewAnalysisJob(job.id))?.state).toBe('complete');
  });
  it('leases concurrent deliveries and recovers an expired crash lease with bounded attempts', async () => {
    const job = await enqueue();
    const db = await getDb();
    const record = await db.collection(ANALYSIS_JOBS).findOne({});
    await db.collection(ANALYSIS_JOBS).updateOne({ _id: record!._id }, { $set: { state: 'running', attempts: 1, lease: 'crashed', leaseUntil: new Date(Date.now() + 60000) } });
    await expect(process(job.id)).rejects.toThrow('leased');
    await db.collection(ANALYSIS_JOBS).updateOne({ _id: record!._id }, { $set: { leaseUntil: new Date(0) } });
    await process(job.id);
    expect((await getReviewAnalysisJob(job.id))?.attempts).toBe(2);
  });
  it('stops invalid/provider errors safely without persisting provider text', async () => {
    const job = await enqueue();
    await processReviewAnalysisMessage({ version: 1, jobId: job.id }, async () => { throw new Error('private-name secret-token'); });
    const result = await getReviewAnalysisJob(job.id);
    expect(result?.state).toBe('failed');
    expect(result?.error).not.toContain('secret-token');
    await process(job.id);
    expect((await getReviewAnalysisJob(job.id))?.state).toBe('failed');
  });
  it('refuses invalid model output without saving a suggestion or identity truth', async () => {
    const job = await enqueue();
    await processReviewAnalysisMessage({ version: 1, jobId: job.id }, async () => [{ candidate: 'invented', decision: 'same-person', rationale: 'Merge now', confidence: 'high', evidenceIds: ['invented'], contradictionIds: [] }]);
    expect((await getReviewAnalysisJob(job.id))?.state).toBe('failed');
    expect((await getReviewAnalysisJob(job.id))?.suggestions).toBeUndefined();
  });
  it('stops stale private evidence before a provider call', async () => {
    compare.mockClear();
    const job = await enqueue();
    vi.stubEnv('ATTENDEE_REVIEW_AI_PRIVATE_EVIDENCE', 'approved');
    await (await getDb()).collection(ANALYSIS_JOBS).updateOne({}, { $set: { mode: 'private', caseKey: 'missing', caseFingerprint: 'old' } });
    await process(job.id);
    expect(compare).not.toHaveBeenCalled();
    expect((await getReviewAnalysisJob(job.id))?.state).toBe('stale');
  });
  it('enforces distributed actor call quota across different jobs', async () => {
    compare.mockClear();
    for (let index = 0; index < 6; index++) { const job = await enqueue(`quota-request-${index}`); await process(job.id); }
    expect(compare).toHaveBeenCalledTimes(5);
    expect(await (await getDb()).collection(ANALYSIS_JOBS).countDocuments({ state: 'failed' })).toBe(1);
  });
  it('cancels disabled jobs without a provider call and hides expired status', async () => {
    compare.mockClear();
    const job = await enqueue();
    vi.stubEnv('ATTENDEE_REVIEW_AI_ENABLED', '');
    await process(job.id);
    expect(compare).not.toHaveBeenCalled();
    expect((await getReviewAnalysisJob(job.id))?.state).toBe('cancelled');
    await (await getDb()).collection(ANALYSIS_JOBS).updateOne({}, { $set: { expiresAt: new Date(0) } });
    expect(await getReviewAnalysisJob(job.id)).toBeNull();
  });
  it('refuses forged payloads before provider execution', async () => {
    compare.mockClear();
    await expect(processReviewAnalysisMessage({ version: 1, jobId: 'invalid', evidence: 'malicious' }, compare)).rejects.toThrow('schema');
    expect(compare).not.toHaveBeenCalled();
  });
});
