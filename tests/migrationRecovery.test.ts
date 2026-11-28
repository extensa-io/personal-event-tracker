import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { captureMigrationBackup, restoreMigrationRehearsal } from '@/lib/attendees/migration';
import { compensateMigrationRehearsal } from '@/lib/attendees/migrationRecovery';
async function fixture() {
  const db = await getDb();
  await db.collection('events').insertOne({ _id: new ObjectId(), name: 'Synthetic', report: { attendees: { total: 777 } } });
  const before = await captureMigrationBackup(db);
  const target = db.client.db(`attendee_rehearsal_${new ObjectId()}`);
  await restoreMigrationRehearsal(before, target);
  await target.collection('events').updateOne({}, { $set: { sessions: [{ _id: new ObjectId() }] } });
  await target.collection('badgeDeliveries').insertOne({ sourceKey: 'synthetic' });
  return { db, before, target, after: await captureMigrationBackup(target) };
}
describe('Conservative local migration recovery', () => {
  it('restores exact document state, retaining indexes and production untouched', async () => {
    const { before, after, target, db } = await fixture();
    try {
      expect((await compensateMigrationRehearsal(before, after, target)).restored).toBe(true);
      expect(await target.collection('badgeDeliveries').countDocuments()).toBe(0);
      expect((await target.collection('events').findOne({}))!.sessions).toBeUndefined();
      expect((await db.collection('events').findOne({}))!.report.attendees.total).toBe(777);
      await expect(compensateMigrationRehearsal(before, after, db)).rejects.toThrow('rehearsal');
    } finally { await target.dropDatabase(); }
  });
  it('refuses newer writes transactionally without removing source histories', async () => {
    const { before, after, target } = await fixture();
    try {
      await target.collection('events').updateOne({}, { $set: { name: 'Newer edit' } });
      await expect(compensateMigrationRehearsal(before, after, target)).rejects.toThrow('Newer writes');
      expect(await target.collection('badgeDeliveries').countDocuments()).toBe(1);
      await expect(compensateMigrationRehearsal({ ...before, digest: 'forged' }, after, target)).rejects.toThrow('integrity');
    } finally { await target.dropDatabase(); }
  });
});
