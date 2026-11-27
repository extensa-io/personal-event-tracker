import { handleCallback } from '@vercel/queue';
import { processReviewAnalysisMessage, AnalysisJobError } from '@/lib/attendees/reviewAnalysisJobs';

export const runtime = 'nodejs';
export const maxDuration = 60;
// vercel.json registers this as an internet-inaccessible queue consumer.
const callback = handleCallback(async (message: unknown) => {
  await processReviewAnalysisMessage(message);
}, { visibilityTimeoutSeconds: 90, retry: error => {
  // Invalid messages cannot execute DB/provider work; don't retry poison payloads.
  if (error instanceof AnalysisJobError && error.code === 'INVALID') return { acknowledge: true };
  return { afterSeconds: 90 };
} });

// Narrow the SDK's multi-framework input union to the App Router Request contract.
export async function POST(request: Request): Promise<Response> {
  return callback(request);
}
