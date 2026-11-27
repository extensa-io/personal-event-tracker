import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { listAttendeeReviews, previewAttendeeReview } from '@/server/repositories/attendeeReviewRepository';
import { previewReviewBatch, confirmReviewBatch } from '@/lib/attendees/reviewBatch';
async function fixtures() {
  const db = await getDb();
  for (const name of ['First Person', 'Second Person']) {
    await db.collection('attendees').insertMany([{ name, emails: [`${name[0]}a@example.com`], company: '', jobTitle: '' }, { name, emails: [`${name[0]}b@example.com`], company: '', jobTitle: '' }]);
  }
  const rows = (await listAttendeeReviews()).rows;
  const previews = [];
  for (const row of rows) previews.push(await previewAttendeeReview(row.key, row.fingerprint, 'defer', [], 'actor'));
  return previews;
}
describe('Explicit selected batch review', () => {
  it('requires reviewed items, actor and current revisions', async () => {
    await expect(previewReviewBatch([], 'actor', true)).rejects.toThrow();
    const items = await fixtures();
    await expect(previewReviewBatch(items, 'other', true)).rejects.toThrow();
    await expect(previewReviewBatch([items[0], items[0]], 'actor', true)).rejects.toThrow();
  });
  it('reports independent stale failures and idempotently retries successful items', async () => {
    const items = await fixtures();
    const batch = await previewReviewBatch(items, 'actor', true);
    const changed = items[1].case.candidates[0];
    await (await getDb()).collection('attendees').updateOne({ _id: new ObjectId(changed.id) }, { $set: { name: 'Changed Person' } });
    const result = await confirmReviewBatch(batch.id, 'actor', 'Reviewed all selected items', true);
    expect(result.results[0].status).toBe('applied');
    expect(result.results[1]).toMatchObject({ status: 'failed', code: 'STALE' });
    expect(await confirmReviewBatch(batch.id, 'actor', 'Reviewed all selected items', true)).toEqual(result);
    expect(await (await getDb()).collection('attendeeIdentityChanges').countDocuments()).toBe(0);
  });
});
