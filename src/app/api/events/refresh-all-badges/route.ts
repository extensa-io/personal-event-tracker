/** Transitional endpoint: returns 202/job ID, never performs a sequential refresh loop.
 * Supply JSON { requestKey } to safely retry an ambiguous enqueue.
 */
export { processingJobsPost as POST } from '@/lib/attendees/processingJobApi';
