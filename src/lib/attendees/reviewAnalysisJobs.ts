import { ObjectId } from 'mongodb';
import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { send } from '@vercel/queue';
import { getDb } from '@/lib/db';
import { ANTHROPIC_MODEL } from '@/lib/ai-model';
import { currentReviewCases } from '@/server/repositories/attendeeReviewRepository';
import { buildReviewAnalysisInput, validateReviewAnalysis, REVIEW_ANALYSIS_PROMPT, type ReviewAnalysisInput, type ReviewAnalysisSuggestion } from './reviewAnalysis';
import { reviewDigest } from './reviewCandidates';

export const ANALYSIS_JOBS = 'attendeeReviewAnalysisJobs';
export const ANALYSIS_TOPIC = 'attendee-review-analysis-v1';
export class AnalysisJobError extends Error {
  constructor(public code: 'DISABLED' | 'INVALID' | 'STALE' | 'RATE_LIMIT' | 'BUSY' | 'DISPATCH', message: string) { super(message); }
}
interface AnalysisJob {
  _id: ObjectId;
  requestDigest: string;
  actorId: string;
  mode: 'synthetic' | 'private';
  caseKey?: string;
  caseFingerprint?: string;
  input: ReviewAnalysisInput;
  model: string;
  state: 'dispatching' | 'queued' | 'running' | 'complete' | 'failed' | 'stale' | 'cancelled';
  attempts: number;
  lease?: string;
  leaseUntil?: Date;
  createdAt: Date;
  expiresAt: Date;
  messageId?: string | null;
  candidates?: { label: string; id: string; name: string }[];
  feedback?: { candidate: string; actorId: string; reason: string; createdAt: Date }[];
  suggestions?: ReviewAnalysisSuggestion[];
  error?: string;
}
export const analysisEnabled = () => process.env.ATTENDEE_REVIEW_AI_ENABLED === 'true';
const privateEnabled = () => process.env.ATTENDEE_REVIEW_AI_PRIVATE_EVIDENCE === 'approved';
const invalid = (message: string): never => { throw new AnalysisJobError('INVALID', message); };

function syntheticInput(): ReviewAnalysisInput {
  return buildReviewAnalysisInput({ key: 'synthetic', kind: 'ownership-conflict', name: 'Synthetic Alex Rivera', emails: ['synthetic@source.example'], badges: [],
    candidates: [{ id: 'synthetic-a', name: 'Synthetic Alex Rivera', emails: ['synthetic@candidate.example'], company: '', onRoster: false, evidence: ['Exact normalized name — not proof of identity', 'Competing alias owner; different people remain possible'] }],
    candidateLimitReached: false, fingerprint: 'synthetic', priority: 0, warnings: [] });
}

/** Atomic, distributed worst-case token reservation. Includes failed and crashed attempts. */
async function reserveBudget(db: Awaited<ReturnType<typeof getDb>>, actorId: string, session: import('mongodb').ClientSession) {
  const hour = new Date().toISOString().slice(0, 13);
  const limits: [string, number][] = [[`global:${hour}`, 20], [`actor:${reviewDigest(actorId)}:${hour}`, 5]];
  for (const [key, limit] of limits) {
    const collection = db.collection<{ _id: string; count: number; expiresAt: Date }>('attendeeReviewAnalysisBudgets');
    await collection.updateOne({ _id: key }, { $setOnInsert: { count: 0, expiresAt: new Date(Date.now() + 2 * 3600000) } }, { upsert: true, session });
    const claimed = await collection.updateOne({ _id: key, count: { $lt: limit } }, { $inc: { count: 1 } }, { session });
    if (claimed.modifiedCount !== 1) throw new AnalysisJobError('RATE_LIMIT', 'Hourly AI call budget exhausted; no provider call made');
  }
}
export async function enqueueReviewAnalysis(body: { key?: string; fingerprint?: string; synthetic?: boolean; requestKey: string }, actorId: string) {
  if (!analysisEnabled()) throw new AnalysisJobError('DISABLED', 'AI analysis is disabled. Deterministic evidence and human review remain available.');
  if (!/^[a-zA-Z\d_-]{8,100}$/.test(body.requestKey) || !actorId) invalid('A valid request key and actor are required');
  const mode = body.synthetic === true ? 'synthetic' : 'private';
  if (mode === 'private' && !privateEnabled()) throw new AnalysisJobError('DISABLED', 'Private evidence processing has not been approved. Only synthetic smoke tests are enabled.');
  if (mode === 'private') {
    const db = await getDb();
    for (const name of [ANALYSIS_JOBS, 'attendeeReviewAnalysisBudgets']) {
      const exists = await db.listCollections({ name }, { nameOnly: true }).hasNext();
      const indexes = exists ? await db.collection(name).indexes() : [];
      if (!indexes.some(index => index.expireAfterSeconds === 0 && index.key.expiresAt === 1 && Object.keys(index.key).length === 1)) {
        throw new AnalysisJobError('DISABLED', 'Private analysis requires reviewed retention indexes before enablement. No private evidence was sent.');
      }
    }
  }
  let input = syntheticInput();
  let candidates: AnalysisJob['candidates'] = [{ label: 'c1', id: '', name: 'Synthetic Alex Rivera' }];
  if (mode === 'private') {
    if (typeof body.key !== 'string' || body.key.length > 200 || typeof body.fingerprint !== 'string' || !/^[a-f\d]{64}$/.test(body.fingerprint)) invalid('Invalid review evidence reference');
    const item = (await currentReviewCases()).find(item => item.key === body.key);
    if (!item || item.fingerprint !== body.fingerprint) throw new AnalysisJobError('STALE', 'Review evidence changed; reload before analysis');
    candidates = item.candidates.map((candidate, index) => ({ label: `c${index + 1}`, id: candidate.id, name: candidate.name }));
    try { input = buildReviewAnalysisInput(item); } catch { invalid('Complete bounded alternatives required for analysis'); }
  }
  const db = await getDb();
  // Stable _id supplies uniqueness without depending on an unapplied operational index.
  const id = new ObjectId(reviewDigest({ actorId, requestKey: body.requestKey }).slice(0, 24));
  const requestDigest = reviewDigest({ mode, key: body.key, fingerprint: body.fingerprint, input, model: ANTHROPIC_MODEL });
  const record: AnalysisJob = { _id: id, requestDigest, actorId, mode, ...(mode === 'private' ? { caseKey: body.key, caseFingerprint: body.fingerprint } : {}),
    input, candidates, model: ANTHROPIC_MODEL, state: 'dispatching', attempts: 0, createdAt: new Date(), expiresAt: new Date(Date.now() + 86400000) };
  await db.collection<AnalysisJob>(ANALYSIS_JOBS).updateOne({ _id: id }, { $setOnInsert: record }, { upsert: true });
  const existing = await db.collection<AnalysisJob>(ANALYSIS_JOBS).findOne({ _id: id });
  if (!existing || existing.requestDigest !== requestDigest) return invalid('Request key was used for different evidence');
  if (existing.expiresAt <= new Date()) throw new AnalysisJobError('STALE', 'Analysis request expired; use a new request key');
  if (['complete', 'running', 'stale', 'cancelled'].includes(existing.state)) return { id: id.toHexString(), state: existing.state };
  if (existing.state === 'failed' && existing.attempts > 0) return { id: id.toHexString(), state: existing.state };
  try {
    // Queue stores opaque job reference only, never source evidence or credentials.
    const result = await send(ANALYSIS_TOPIC, { version: 1, jobId: id.toHexString() }, { idempotencyKey: `analysis-${id}`, retentionSeconds: 3600 });
    await db.collection<AnalysisJob>(ANALYSIS_JOBS).updateOne({ _id: id, state: { $in: ['dispatching', 'failed'] }, attempts: 0 }, { $set: { state: 'queued', messageId: result.messageId }, $unset: { error: '' } });
    return { id: id.toHexString(), state: 'queued' };
  } catch {
    await db.collection<AnalysisJob>(ANALYSIS_JOBS).updateOne({ _id: id, state: 'dispatching' }, { $set: { state: 'failed', error: 'Queue dispatch failed; retry the same request key. Acceptance may be ambiguous.' } });
    throw new AnalysisJobError('DISPATCH', 'Queue dispatch could not be confirmed. Retry the same request key; no false queued status is reported.');
  }
}

export async function getReviewAnalysisJob(id: string) {
  if (!/^[a-f\d]{24}$/i.test(id)) invalid('Invalid analysis job ID');
  const job = await (await getDb()).collection<AnalysisJob>(ANALYSIS_JOBS).findOne({ _id: new ObjectId(id), expiresAt: { $gt: new Date() } });
  if (!job) return null;
  return { id, state: job.state, mode: job.mode, attempts: job.attempts, caseKey: job.caseKey, caseFingerprint: job.caseFingerprint, model: job.model,
    promptVersion: job.input.promptVersion, candidateVersion: job.input.candidateVersion,
    createdAt: job.createdAt.toISOString(), expiresAt: job.expiresAt.toISOString(), error: job.error,
    candidates: job.candidates, feedback: job.feedback?.map(item => ({ candidate: item.candidate, reason: item.reason, createdAt: item.createdAt.toISOString() })),
    suggestions: job.suggestions, evidence: job.state === 'complete' ? job.input.evidence : undefined };
}

export async function rejectReviewAnalysisSuggestion(id: string, candidate: string, reason: string, actorId: string) {
  if (!/^[a-f\d]{24}$/i.test(id) || !/^c\d{1,2}$/.test(candidate) || !actorId || typeof reason !== 'string' || !reason.trim() || reason.length > 500) invalid('Valid analysis, candidate and rejection reason required');
  const db = await getDb();
  const job = await db.collection<AnalysisJob>(ANALYSIS_JOBS).findOne({ _id: new ObjectId(id), state: 'complete', expiresAt: { $gt: new Date() } });
  if (!job || !job.suggestions?.some(item => item.candidate === candidate)) invalid('Completed suggestion unavailable');
  await db.collection<AnalysisJob>(ANALYSIS_JOBS).updateOne({ _id: new ObjectId(id), state: 'complete', 'feedback.candidate': { $ne: candidate }, expiresAt: { $gt: new Date() } },
    { $push: { feedback: { candidate, actorId, reason: reason.trim(), createdAt: new Date() } } });
  return { ok: true, identityChanged: false };
}

export async function compareReviewEvidence(input: ReviewAnalysisInput, model: string): Promise<ReviewAnalysisSuggestion[]> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Provider unavailable');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 20000, maxRetries: 0 });
  const result = await client.messages.create({ model, max_tokens: 2400, system: REVIEW_ANALYSIS_PROMPT,
    messages: [{ role: 'user', content: JSON.stringify(input.evidence) }],
    tools: [{ name: 'submit_comparison', description: 'Submit advisory identity evidence comparisons. Never mutate identity.', input_schema: {
      type: 'object', additionalProperties: false, required: ['suggestions'], properties: { suggestions: { type: 'array', minItems: 1, maxItems: 12, items: {
        type: 'object', additionalProperties: false, required: ['decision', 'candidate', 'rationale', 'evidenceIds', 'contradictionIds', 'confidence'], properties: {
          decision: { type: 'string', enum: ['same-person', 'different-person', 'insufficient-evidence'] }, candidate: { type: 'string', enum: [...new Set(input.evidence.map(item => item.candidate).filter(candidate => candidate !== 'source'))] },
          rationale: { type: 'string', maxLength: 600 }, confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          evidenceIds: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string' } }, contradictionIds: { type: 'array', maxItems: 12, items: { type: 'string' } },
        },
      } } },
    } }], tool_choice: { type: 'tool', name: 'submit_comparison' },
  }, { signal: AbortSignal.timeout(25000) });
  const calls = result.content.filter(block => block.type === 'tool_use');
  if (result.stop_reason === 'max_tokens' || calls.length !== 1 || calls[0].name !== 'submit_comparison') throw new Error('Invalid provider response');
  const output = calls[0].input as Record<string, unknown>;
  if (!output || Object.keys(output).length !== 1) throw new Error('Unexpected provider output');
  return validateReviewAnalysis(output.suggestions, input);
}

/** Called only by the private queue callback. Never imports merge/attribution write primitives. */
export async function processReviewAnalysisMessage(payload: unknown, compare = compareReviewEvidence) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) invalid('Invalid queue payload');
  const message = payload as Record<string, unknown>;
  if (Object.keys(message).length !== 2 || message.version !== 1 || typeof message.jobId !== 'string' || !/^[a-f\d]{24}$/i.test(message.jobId)) invalid('Invalid queue schema');
  const db = await getDb();
  const jobs = db.collection<AnalysisJob>(ANALYSIS_JOBS);
  const id = new ObjectId(message.jobId as string);
  const job = await jobs.findOne({ _id: id });
  if (!job || ['complete', 'failed', 'stale', 'cancelled'].includes(job.state) && job.attempts > 0) return;
  if (job.expiresAt <= new Date() || !analysisEnabled() || job.mode === 'private' && !privateEnabled()) {
    await jobs.updateOne({ _id: id }, { $set: { state: 'cancelled', error: 'Analysis expired or processing disabled' }, $unset: { suggestions: '' } }); return;
  }
  if (job.mode === 'private') {
    const current = (await currentReviewCases()).find(item => item.key === job.caseKey);
    if (!current || current.fingerprint !== job.caseFingerprint) {
      await jobs.updateOne({ _id: id }, { $set: { state: 'stale', error: 'Evidence changed before analysis' } }); return;
    }
  }
  const lease = randomUUID();
  const session = db.client.startSession();
  let claimed = false;
  try {
    await session.withTransaction(async () => {
      claimed = false;
      const current = await jobs.findOne({ _id: id }, { session });
      if (!current || ['complete', 'cancelled', 'stale'].includes(current.state) || current.state === 'failed' && current.attempts > 0) return;
      if (current.leaseUntil && current.leaseUntil > new Date()) throw new AnalysisJobError('BUSY', 'Analysis is leased; retry later');
      if (current.attempts >= 3) { await jobs.updateOne({ _id: id }, { $set: { state: 'failed', error: 'Crash/retry limit reached; start a reviewed new request' } }, { session }); return; }
      await reserveBudget(db, current.actorId, session);
      const result = await jobs.updateOne({ _id: id, attempts: current.attempts }, { $set: { state: 'running', lease, leaseUntil: new Date(Date.now() + 60000) }, $inc: { attempts: 1 }, $unset: { error: '' } }, { session });
      claimed = result.modifiedCount === 1;
    });
  } catch (error) {
    if (error instanceof AnalysisJobError && error.code === 'RATE_LIMIT') {
      await jobs.updateOne({ _id: id, state: { $ne: 'running' } }, { $set: { state: 'failed', attempts: 1, error: 'Hourly provider budget exhausted; start a new request later' } }); return;
    }
    throw error;
  } finally { await session.endSession(); }
  if (!claimed) return;
  try {
    const suggestions = validateReviewAnalysis(await compare(job.input, job.model), job.input);
    // A newer source snapshot invalidates suggestions, never human decisions.
    const current = job.mode === 'private' ? (await currentReviewCases()).find(item => item.key === job.caseKey) : undefined;
    const stale = job.mode === 'private' && (!current || current.fingerprint !== job.caseFingerprint);
    const disabled = !analysisEnabled() || job.mode === 'private' && !privateEnabled();
    await jobs.updateOne({ _id: id, lease }, { $set: stale || disabled ? { state: stale ? 'stale' : 'cancelled', error: 'Evidence changed or processing disabled' } : { state: 'complete', suggestions }, $unset: { lease: '', leaseUntil: '' } });
  } catch {
    // Provider errors may contain private input/credentials: never persist or log them.
    await jobs.updateOne({ _id: id, lease }, { $set: { state: 'failed', error: 'Provider unavailable or invalid comparison. Use deterministic evidence; no identity changes occurred.' }, $unset: { lease: '', leaseUntil: '' } });
  }
}
