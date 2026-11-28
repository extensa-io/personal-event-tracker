import { describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { captureMigrationBackup, restoreMigrationRehearsal, createMigrationManifest, rehearseMigration, approveMigrationManifest, applyApprovedHistoryEvent, retainReviewedEventQuarantine, verifyMigrationProjection } from '@/lib/attendees/migration';
import type { IEarnedBadgeSource } from '@/server/models/attendeeHistory';
import { ingestEventHistory, getCanonicalEventComparison } from '@/server/repositories/attendeeHistoryRepository';
import { eventHistoryDigest } from '@/lib/attendees/projections';
import type { IEvent } from '@/server/models/event';
const source: IEarnedBadgeSource = { sourceId: 'fixture-award', provider: 'skills', accountId: 'fixture-account', templateId: 'fixture-template',
  name: 'Synthetic Person', email: 'fixture@example.com', badgeName: 'Fixture Badge', coursePath: '/learn/course/fixture/assessment', earnedAt: null, passed: true };
async function fixture() {
  const db = await getDb(); const attendeeId = new ObjectId(); const eventId = new ObjectId();
  await db.collection('attendees').insertOne({ _id: attendeeId, name: 'Synthetic Person', emails: ['fixture@example.com'] });
  await db.collection('events').insertOne({ _id: eventId, name: 'Synthetic event', attendeeListSource: 'imported', eventAttendees: [{ attendeeId, engagement: 'low' }],
    sessions: [{ _id: new ObjectId(), badges: [{ name: 'Fixture Badge', link: source.coursePath }] }],
    report: { attendees: { total: 777, totalIsManual: true, totalBadges: 1, badgedAttendees: 1, badgesByAttendees: 1 } } });
  return { db, eventId, attendeeId };
}
describe('Guarded migration and recovery rehearsals', () => {
  it('backs up typed source data/indexes and restores only a separate empty rehearsal database', async () => {
    const { db, eventId } = await fixture();
    await db.collection('attendees').createIndex({ emails: 1 }, { unique: true });
    const backup = await captureMigrationBackup(db);
    const target = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
    try {
      await restoreMigrationRehearsal(backup, target);
      expect((await target.collection('events').findOne({ _id: eventId }))?.report.attendees.total).toBe(777);
      expect((await target.collection('attendees').indexes()).some(index => index.unique && index.key.emails)).toBe(true);
      await expect(restoreMigrationRehearsal(backup, target)).rejects.toThrow('empty');
      await expect(restoreMigrationRehearsal(backup, db)).rejects.toThrow('separate');
      await expect(restoreMigrationRehearsal({ ...backup, digest: 'forged' }, db.client.db('attendee_rehearsal_forged'))).rejects.toThrow('integrity');
    } finally { await target.dropDatabase(); }
  });
  it('runs real ingestion/parity and one-badge/manual invariants in rehearsal without changing source', async () => {
    const { db, eventId } = await fixture(); const backup = await captureMigrationBackup(db);
    const manifest = await createMigrationManifest(backup, new Map([[eventId.toHexString(), [source, source]]]));
    const target = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
    try {
      await restoreMigrationRehearsal(backup, target);
      const result = await rehearseMigration(manifest, target);
      expect(result.requiresReview).toBe(false);
      expect(result.results[0].metrics).toMatchObject({ attendanceOccurrences: 777, totalBadges: 1, badgedAttendees: 1, badgesByAttendees: 1 });
      expect(await target.collection('badgeDeliveries').countDocuments()).toBe(1);
      expect(await db.collection('badgeDeliveries').countDocuments()).toBe(0);
      const second = await rehearseMigration(manifest, target);
      expect(second.results[0].state).toBe('ready');
      expect(await target.collection('attendeeAchievements').countDocuments()).toBe(1);
      // Recovery means an independent original snapshot restore, never arbitrary one-click in-place undo.
      const restored = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
      try { await restoreMigrationRehearsal(backup, restored); expect(await restored.collection('badgeDeliveries').countDocuments()).toBe(0); }
      finally { await restored.dropDatabase(); }
    } finally { await target.dropDatabase(); }
  });
  it('rehearses 52-event migration with repeat attendance and one canonical achievement', async () => {
    const { db, eventId } = await fixture();
    const original = (await db.collection<IEvent>('events').findOne({ _id: eventId }))!;
    const copies = Array.from({ length: 51 }, () => ({ ...original, _id: new ObjectId() }));
    await db.collection('events').insertMany(copies);
    const ids = [eventId, ...copies.map(event => event._id)];
    const backup = await captureMigrationBackup(db);
    const manifest = await createMigrationManifest(backup, new Map(ids.map(id => [id.toHexString(), [source]])));
    const target = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
    try {
      await restoreMigrationRehearsal(backup, target);
      const report = await rehearseMigration(manifest, target);
      expect(report.results).toHaveLength(52); expect(report.requiresReview).toBe(false);
      expect(await target.collection('attendeeParticipations').countDocuments()).toBe(52);
      expect(await target.collection('badgeDeliveries').countDocuments()).toBe(1);
      expect(await target.collection('attendeeAchievements').countDocuments()).toBe(1);
      expect((await target.collection('attendeeAchievements').findOne({}))!.observations).toHaveLength(52);
      expect(await db.collection('attendeeParticipations').countDocuments()).toBe(0);
    } finally { await target.dropDatabase(); }
  });
  it('flags alias collisions, missing definition keys and dangling references before approval', async () => {
    const { db, eventId } = await fixture();
    await db.collection('attendees').insertOne({ name: 'Another synthetic profile', emails: [' FIXTURE@example.com '] });
    const backup = await captureMigrationBackup(db);
    const manifest = await createMigrationManifest(backup, new Map([[eventId.toHexString(), [{ ...source, templateId: null }]]]));
    expect(manifest.blockers).toHaveLength(2);
    vi.stubEnv('ATTENDEE_HISTORY_BACKFILL_ENABLED', 'approved');
    await expect(approveMigrationManifest(manifest, 'admin', 'reviewed', 'restore-receipt')).rejects.toThrow('blocked');
  });
  it('requires explicit approval, rejects forged/stale input and applies immutable reviewed sources only', async () => {
    const { db, eventId } = await fixture(); const backup = await captureMigrationBackup(db);
    const manifest = await createMigrationManifest(backup, new Map([[eventId.toHexString(), [source]]]));
    vi.stubEnv('ATTENDEE_HISTORY_BACKFILL_ENABLED', '');
    await expect(approveMigrationManifest(manifest, 'admin', 'reviewed', 'receipt')).rejects.toThrow('approval');
    vi.stubEnv('ATTENDEE_HISTORY_BACKFILL_ENABLED', 'approved');
    await expect(approveMigrationManifest({ ...manifest, digest: 'forged' }, 'admin', 'reviewed', 'receipt')).rejects.toThrow('invalid');
    const id = await approveMigrationManifest(manifest, 'admin', 'Reviewed all comparison differences', 'isolated restore verified');
    await expect(applyApprovedHistoryEvent(id, eventId.toHexString())).rejects.toThrow('unique history indexes');
    await db.collection('attendeeIdentities').createIndex({ sourceKey: 1 }, { unique: true });
    await db.collection('badgeDeliveries').createIndex({ sourceKey: 1 }, { unique: true });
    await db.collection('attendeeParticipations').createIndex({ eventId: 1, attendeeId: 1 }, { unique: true });
    await db.collection('attendeeAchievements').createIndex({ attendeeId: 1, definitionKey: 1 }, { unique: true });
    await applyApprovedHistoryEvent(id, eventId.toHexString()); await applyApprovedHistoryEvent(id, eventId.toHexString());
    expect(await db.collection('badgeDeliveries').countDocuments()).toBe(1);
    await db.collection('attendees').updateOne({}, { $set: { emails: ['changed@example.com'] } });
    await expect(applyApprovedHistoryEvent(id, eventId.toHexString())).rejects.toThrow('ownership changed');
  });
  it('retains precisely reviewed conflict quarantine without granting attendance or changing metrics/aliases', async () => {
    const { db, eventId, attendeeId } = await fixture();
    await db.collection('events').updateOne({ _id: eventId }, { $set: {
      badgeEmailConflicts: [{ name: 'Synthetic', emails: ['fixture@example.com'], badges: ['Fixture Badge'], attendeeId: attendeeId.toHexString(), conflicts: [] }],
    } });
    const backup = await captureMigrationBackup(db);
    const manifest = await createMigrationManifest(backup, new Map([[eventId.toHexString(), [source]]]));
    const target = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
    try {
      await restoreMigrationRehearsal(backup, target); await rehearseMigration(manifest, target);
      const projection = (await getCanonicalEventComparison(eventId, undefined, target))!;
      expect(projection.state).toBe('issues');
      expect(() => verifyMigrationProjection(manifest.events[0], projection)).toThrow('requires review');
      const retained = retainReviewedEventQuarantine(manifest, projection, 'Retain conflict, no identity decision');
      expect(verifyMigrationProjection(retained.events[0], projection)).toEqual({ historyIngested: true, quarantineRetained: true, readyForCutover: false });
      expect(projection.metrics.badgedAttendees).toBe(0);
      expect((await target.collection('attendees').findOne({ _id: attendeeId }))!.emails).toEqual(['fixture@example.com']);
      expect((await target.collection('events').findOne({ _id: eventId }))!.report.attendees.badgedAttendees).toBe(1);
      expect(() => verifyMigrationProjection(retained.events[0], { ...projection, issues: [] })).toThrow('changed');
      expect(() => retainReviewedEventQuarantine(manifest, { ...projection, issues: [{ sourceId: source.sourceId, code: 'missing-template-id' }] }, 'reason')).toThrow('Only explicit');
      expect(() => retainReviewedEventQuarantine({ ...manifest, digest: 'forged' }, projection, 'reason')).toThrow('Valid');
    } finally { await target.dropDatabase(); }
  });
  it('retains immutable source-key conflict refusal in restored data', async () => {
    const { db, eventId } = await fixture(); const backup = await captureMigrationBackup(db);
    const target = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
    try {
      await restoreMigrationRehearsal(backup, target);
      const event = (await target.collection<IEvent>('events').findOne({ _id: eventId }))!;
      await ingestEventHistory(eventId, [source], eventHistoryDigest(event), target);
      await expect(ingestEventHistory(eventId, [{ ...source, name: 'Changed source' }], eventHistoryDigest(event), target)).rejects.toThrow('source key changed');
      expect(await target.collection('badgeDeliveries').countDocuments()).toBe(1);
    } finally { await target.dropDatabase(); }
  });
});
