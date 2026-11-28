import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization, type AuthContext, hashApiKey } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { UserRole } from '@/server/models/user';
import { enqueueProcessingJob, getProcessingJob, listProcessingJobs, controlProcessingJob, ProcessingJobError, processingEnabled } from './processingJobs';

function actor(context: AuthContext, request: NextRequest) {
  return context.source === 'session' ? `session:${context.userId}` : `key:${hashApiKey(request.headers.get('authorization') ?? '')}`;
}
async function safe(handler: () => Promise<NextResponse>) {
  try { return await handler(); }
  catch (error) {
    if (error instanceof ProcessingJobError) return NextResponse.json({ error: error.message, code: error.code },
      { status: { INVALID: 400, DISABLED: 503, BUSY: 409, DISPATCH: 503, NOT_FOUND: 404 }[error.code] });
    return NextResponse.json({ error: 'Processing request failed. Retry with the same request key.' }, { status: 500 });
  }
}
export async function processingJobsGet(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => safe(async () => NextResponse.json({ enabled: processingEnabled(), jobs: await listProcessingJobs() })));
}
export async function processingJobsPost(request: NextRequest) {
  return withAuthorization(request, Permissions.UPDATE, async context => safe(async () => {
    let body;
    try { body = await request.json(); } catch { throw new ProcessingJobError('INVALID', 'JSON request with requestKey required'); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['requestKey', 'eventIds', 'kind'].includes(key))) throw new ProcessingJobError('INVALID', 'Invalid request');
    // Migration is NEVER editor/API-key authority, even if a flag is configured incorrectly.
    if (body.kind === 'history-backfill') return NextResponse.json({ error: 'History migration requires the reviewed internal migration workflow, not a public refresh API.' }, { status: 403 });
    return NextResponse.json(await enqueueProcessingJob(body, actor(context, request)), { status: 202 });
  }));
}
export async function processingJobGet(request: NextRequest, id: string) {
  return withAuthorization(request, Permissions.READ, async () => safe(async () => {
    const job = await getProcessingJob(id);
    return job ? NextResponse.json(job) : NextResponse.json({ error: 'Job not found' }, { status: 404 });
  }));
}
export async function processingJobPost(request: NextRequest, id: string) {
  return withAuthorization(request, Permissions.UPDATE, async context => safe(async () => {
    let body;
    try { body = await request.json(); } catch { throw new ProcessingJobError('INVALID', 'JSON action required'); }
    if (!body || Object.keys(body).length !== 1 || !['retry', 'cancel'].includes(body.action)) throw new ProcessingJobError('INVALID', 'Use retry or cancel');
    const job = await getProcessingJob(id);
    if (job?.kind === 'history-backfill' && (context.source !== 'session' || context.role !== UserRole.Admin)) return NextResponse.json({ error: 'Admin session required for migration control' }, { status: 403 });
    return NextResponse.json(await controlProcessingJob(id, body.action));
  }));
}
