import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { UserRole } from '@/server/models/user';
import { decideAttendeeReview, listAttendeeReviews, previewAttendeeReview, REVIEW_ACTIONS, REVIEWS } from '@/server/repositories/attendeeReviewRepository';
import { IdentityReconciliationError } from '@/server/repositories/attendeeIdentityRepository';
import { getDb } from '@/lib/db';
import { ObjectId } from 'mongodb';
import type { IAttendeeReview, ReviewAction } from '@/server/models/attendeeReview';
import { AnalysisJobError, enqueueReviewAnalysis, getReviewAnalysisJob, rejectReviewAnalysisSuggestion } from '@/lib/attendees/reviewAnalysisJobs';

import { previewSourceIdentity, confirmSourceIdentity } from '@/lib/attendees/sourceIdentityReview';
import type { SourceDecision } from '@/lib/attendees/sourceIdentityReview';
import { previewReviewBatch, confirmReviewBatch } from '@/lib/attendees/reviewBatch';

function errorResponse(error: unknown) {
  if (error instanceof AnalysisJobError) return NextResponse.json({ error: error.message }, { status: error.code === 'INVALID' ? 400 : error.code === 'RATE_LIMIT' ? 429 : error.code === 'STALE' ? 409 : 503 });
  if (error instanceof IdentityReconciliationError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.code === 'INVALID' ? 400 : error.code === 'NOT_FOUND' ? 404 : 409 });
  return NextResponse.json({ error: 'Review could not be processed. No provider or private diagnostics are exposed.' }, { status: 500 });
}
export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    try {
      const analysisId = request.nextUrl.searchParams.get('analysisId');
      if (analysisId) {
        const job = await getReviewAnalysisJob(analysisId);
        return NextResponse.json(job ?? { error: 'Analysis unavailable or expired' }, { status: job ? 200 : 404, headers: { 'Cache-Control': 'private, no-store' } });
      }
      return NextResponse.json(await listAttendeeReviews(Number(request.nextUrl.searchParams.get('page') ?? 1), request.nextUrl.searchParams.get('eventId') ?? undefined), { headers: { 'Cache-Control': 'private, no-store' } }); }
    catch (error) { return errorResponse(error); }
  });
}
export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.UPDATE, async context => {
    // Identity evidence/actor provenance requires an authenticated human session.
    if (context.source !== 'session' || !context.userId) return NextResponse.json({ error: 'A user session is required for reviewed decisions' }, { status: 403 });
    const origin = request.headers.get('origin');
    if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: 'Cross-origin review requests are refused' }, { status: 403 });
    try {
      const text = await request.text();
      if (text.length > 8000) return NextResponse.json({ error: 'Request too large' }, { status: 400 });
      let body: Record<string, unknown>;
      try { body = JSON.parse(text); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
      if (body.operation === 'source-preview' || body.operation === 'source-confirm') {
        if (context.role !== UserRole.Admin) return NextResponse.json({ error: 'Source identity decisions require an admin session' }, { status: 403 });
        if (body.operation === 'source-preview') {
          if (typeof body.sourceId !== 'string' || typeof body.action !== 'string' || body.attendeeId !== null && typeof body.attendeeId !== 'string') return NextResponse.json({ error: 'Invalid source preview' }, { status: 400 });
          return NextResponse.json(await previewSourceIdentity(body.sourceId, body.action as SourceDecision, body.attendeeId as string | null, context.userId));
        }
        if (typeof body.id !== 'string' || typeof body.reason !== 'string') return NextResponse.json({ error: 'Invalid source confirmation' }, { status: 400 });
        return NextResponse.json(await confirmSourceIdentity(body.id, context.userId, body.reason));
      }
      if (body.operation === 'batch-preview') {
        if (!Array.isArray(body.items)) return NextResponse.json({ error: 'Select reviewed items' }, { status: 400 });
        return NextResponse.json(await previewReviewBatch(body.items, context.userId, context.role === UserRole.Admin));
      }
      if (body.operation === 'batch-confirm') {
        if (typeof body.id !== 'string' || typeof body.reason !== 'string') return NextResponse.json({ error: 'Invalid batch confirmation' }, { status: 400 });
        return NextResponse.json(await confirmReviewBatch(body.id, context.userId, body.reason, context.role === UserRole.Admin));
      }
      if (body.operation === 'reject-analysis') {
        if (typeof body.id !== 'string' || typeof body.candidate !== 'string' || typeof body.reason !== 'string') return NextResponse.json({ error: 'Invalid suggestion rejection' }, { status: 400 });
        return NextResponse.json(await rejectReviewAnalysisSuggestion(body.id, body.candidate, body.reason, context.userId));
      }
      if (body.operation === 'analysis') {
        if (typeof body.requestKey !== 'string' || body.synthetic !== undefined && typeof body.synthetic !== 'boolean' || body.key !== undefined && typeof body.key !== 'string' || body.fingerprint !== undefined && typeof body.fingerprint !== 'string') return NextResponse.json({ error: 'Invalid analysis request' }, { status: 400 });
        const result = await enqueueReviewAnalysis({ requestKey: body.requestKey, synthetic: body.synthetic as boolean | undefined, key: body.key as string | undefined, fingerprint: body.fingerprint as string | undefined }, context.userId);
        return NextResponse.json(result, { status: 202 });
      }
      let action: ReviewAction;
      if (body.operation === 'preview') {
        if (typeof body.key !== 'string' || typeof body.fingerprint !== 'string' || typeof body.action !== 'string' || !REVIEW_ACTIONS.includes(body.action as ReviewAction) || !Array.isArray(body.selectedAttendeeIds)) return NextResponse.json({ error: 'Invalid preview request' }, { status: 400 });
        action = body.action as ReviewAction;
      } else if (body.operation === 'confirm') {
        if (typeof body.id !== 'string' || !/^[a-f\d]{24}$/i.test(body.id)) return NextResponse.json({ error: 'Invalid preview ID' }, { status: 400 });
        const record = await (await getDb()).collection<IAttendeeReview>(REVIEWS).findOne({ _id: new ObjectId(body.id) });
        if (!record) return NextResponse.json({ error: 'Preview not found' }, { status: 404 });
        action = record.action;
      } else return NextResponse.json({ error: 'Unknown review operation' }, { status: 400 });
      if (['same-person', 'different-people'].includes(action) && context.role !== UserRole.Admin) return NextResponse.json({ error: 'Global identity decisions require an admin session' }, { status: 403 });
      if (body.operation === 'preview') return NextResponse.json(await previewAttendeeReview(body.key as string, body.fingerprint as string, action, body.selectedAttendeeIds as string[], context.userId));
      if (typeof body.revision !== 'number' || typeof body.inputDigest !== 'string' || typeof body.idempotencyKey !== 'string' || typeof body.reason !== 'string') return NextResponse.json({ error: 'Invalid confirmation' }, { status: 400 });
      const result = await decideAttendeeReview({ id: body.id as string, revision: body.revision, inputDigest: body.inputDigest, idempotencyKey: body.idempotencyKey, reason: body.reason, actorId: context.userId });
      return NextResponse.json(result, { status: result.projections === 'failed' ? 202 : 200 });
    } catch (error) { return errorResponse(error); }
  });
}
