import { handleCallback } from '@vercel/queue';
import { processProcessingMessage, ProcessingJobError } from '@/lib/attendees/processingJobs';
export const runtime = 'nodejs';
export const maxDuration = 300;
const callback = handleCallback(async (message: unknown) => { await processProcessingMessage(message); }, {
  visibilityTimeoutSeconds: 420,
  retry: error => error instanceof ProcessingJobError && error.code === 'INVALID' ? { acknowledge: true } : { afterSeconds: 420 },
});
export async function POST(request: Request): Promise<Response> { return callback(request); }
