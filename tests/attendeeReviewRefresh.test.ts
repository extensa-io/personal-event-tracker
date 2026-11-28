import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { syncEventBadges } from '@/lib/badgeSync';
import { getBadgeStatsByUrls } from '@/server/repositories/skillsRepository';
import { listAttendeeReviews, previewAttendeeReview, decideAttendeeReview } from '@/server/repositories/attendeeReviewRepository';
vi.mock('@/server/repositories/skillsRepository', () => ({ getBadgeStatsByUrls: vi.fn() }));
let attendeeId: ObjectId, ownerId: ObjectId, eventId: ObjectId;
beforeEach(async () => {
  const db = await getDb();
  attendeeId = (await db.collection('attendees').insertOne({ name: 'Jordan Smith', emails: ['jordan@old.example'], company: '', jobTitle: '' })).insertedId;
  ownerId = (await db.collection('attendees').insertOne({ name: 'Jordan Smith', emails: ['jordan@new.example'], company: '', jobTitle: '' })).insertedId;
  eventId = (await db.collection('events').insertOne({ name: 'Refresh Fixture', sessions: [{ badges: [{ name: 'Badge', link: 'https://example.com/course' }] }],
    location: { virtual: true }, zoomStats: {}, attendeeListSource: 'imported',
    eventAttendees: [{ attendeeId, engagement: 'meaningful' }],
    report: { attendees: { total: 777, totalIsManual: true, totalBadges: 0, badgedAttendees: 0 } },
  })).insertedId;
  vi.mocked(getBadgeStatsByUrls).mockResolvedValue({ badges: [{ link: 'https://example.com/course', name: 'Badge', totalEarned: 1 }], badgedUsers: [{ name: 'Jordan Smith', emails: ['jordan@new.example'], badges: ['Badge'] }] });
});
async function decide(action: 'different-people' | 'off-roster' | 'event-attribution', ids: string[]) {
  const item = (await listAttendeeReviews(1, eventId.toHexString())).rows[0];
  const preview = await previewAttendeeReview(item.key, item.fingerprint, action, ids, 'admin');
  return decideAttendeeReview({ id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, idempotencyKey: `refresh-${action}`, reason: 'Fixture reviewed', actorId: 'admin' });
}
describe('Review persistence across actual badge sync', () => {
  it('strict background sync reports skills failures without modifying event or treating outage as skip', async () => {
    vi.mocked(getBadgeStatsByUrls).mockRejectedValueOnce(new Error('private connection string'));
    await expect(syncEventBadges(eventId.toHexString(), { strict: true })).rejects.toThrow('provider unavailable');
    expect((await (await getDb()).collection('events').findOne({ _id: eventId }))!.report.attendees.totalBadges).toBe(0);
  });
  it('strict background sync checks cancellation fencing before persisting', async () => {
    await expect(syncEventBadges(eventId.toHexString(), { strict: true, beforePersist: async () => { throw new Error('cancelled'); } })).rejects.toThrow('cancelled');
    expect((await (await getDb()).collection('events').findOne({ _id: eventId }))!.report.attendees.totalBadges).toBe(0);
  });
  it('surfaces strong blocked matches on every refresh without changing aliases or metrics', async () => {
    for (let index = 0; index < 2; index++) {
      await syncEventBadges(eventId.toHexString());
      const event = await (await getDb()).collection('events').findOne({ _id: eventId });
      expect(event!.badgeEmailConflicts).toHaveLength(1);
      expect(event!.badgeEmailConflicts[0].conflicts[0].ownedBy).toBe(ownerId.toHexString());
      expect(event!.report.attendees).toMatchObject({ total: 777, totalBadges: 1, badgedAttendees: 0 });
      expect((await listAttendeeReviews(1, eventId.toHexString())).rows[0].kind).toBe('ownership-conflict');
    }
    expect((await (await getDb()).collection('attendees').findOne({ _id: attendeeId }))!.emails).toEqual(['jordan@old.example']);
  });
  it('strong unowned alternate-domain matches are suggestions, never automatic aliases', async () => {
    await (await getDb()).collection('attendees').deleteOne({ _id: ownerId });
    await syncEventBadges(eventId.toHexString());
    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: eventId });
    expect(event!.possibleMatches).toHaveLength(1);
    expect(event!.report.attendees.badgedAttendees).toBe(0);
    expect((await db.collection('attendees').findOne({ _id: attendeeId }))!.emails).toEqual(['jordan@old.example']);
  });
  it('global rejection survives refresh and blocks re-suggestion/alias changes independently of off-roster', async () => {
    await syncEventBadges(eventId.toHexString());
    await decide('different-people', [attendeeId.toHexString()]);
    await syncEventBadges(eventId.toHexString());
    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: eventId });
    expect(event!.possibleMatches).toEqual([]);
    expect(event!.unlinkedEarners).toHaveLength(1);
    expect(event!.badgeEarnerAssignments).toBeUndefined();
    expect(await db.collection('attendeeIdentityDenials').countDocuments()).toBe(1);
  });
  it.each(['off-roster', 'event-attribution'] as const)('%s persists through refresh, keeps manual totals and never transfers global aliases', async action => {
    await syncEventBadges(eventId.toHexString());
    await decide(action, action === 'event-attribution' ? [attendeeId.toHexString()] : []);
    await syncEventBadges(eventId.toHexString());
    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: eventId });
    expect(event!.badgeEarnerAssignments).toEqual([{ emails: ['jordan@new.example'], attendeeId: action === 'off-roster' ? null : attendeeId.toHexString() }]);
    expect(event!.report.attendees.total).toBe(777);
    expect(event!.report.attendees.badgedAttendees).toBe(action === 'off-roster' ? 0 : 1);
    expect(event!.eventAttendees).toHaveLength(1);
    expect((await db.collection('attendees').findOne({ _id: attendeeId }))!.emails).toEqual(['jordan@old.example']);
    expect((await listAttendeeReviews(1, eventId.toHexString())).total).toBe(0);
  });
  it('refuses to overwrite a newer human decision while source fetching is in flight', async () => {
    vi.mocked(getBadgeStatsByUrls).mockImplementationOnce(async () => {
      await (await getDb()).collection('events').updateOne({ _id: eventId }, { $set: { badgeEarnerAssignments: [{ emails: ['jordan@new.example'], attendeeId: null }] }, $inc: { attendeeIdentityRevision: 1 } });
      return { badges: [], badgedUsers: [] };
    });
    await expect(syncEventBadges(eventId.toHexString())).rejects.toThrow('decisions changed');
    expect((await (await getDb()).collection('events').findOne({ _id: eventId }))!.badgeEarnerAssignments[0].attendeeId).toBeNull();
  });
});
