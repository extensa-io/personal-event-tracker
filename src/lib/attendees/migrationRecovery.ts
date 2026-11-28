import { BSON, type Db } from 'mongodb';
import { MIGRATION_BACKUP_COLLECTIONS, captureMigrationBackup, verifyBackup, type MigrationBackup } from './migration';

/** Conservative recovery rehearsal: refuse ANY newer migration-scope write, not just counters.
 * Deliberately unavailable on production DB names. Production recovery needs separate approval.
 * Installed indexes stay in place; documents are restored exactly to the original snapshot.
 */
export async function compensateMigrationRehearsal(before: MigrationBackup, after: MigrationBackup, target: Db) {
  if (!target.databaseName.startsWith('attendee_rehearsal_') || target.databaseName !== after.database) throw new Error('Recovery only permitted in matching rehearsal database');
  // Authenticate both snapshots using the same backup validation used by normal restore.
  verifyBackup(before); verifyBackup(after);
  const session = target.client.startSession();
  try {
    await session.withTransaction(async () => {
      for (const name of MIGRATION_BACKUP_COLLECTIONS) {
        const expected = after.collections.find(entry => entry.name === name)!;
        const current = await target.collection(name).find({}, { session }).sort({ _id: 1 }).toArray();
        if (!Buffer.from(BSON.serialize({ documents: current })).equals(Buffer.from(expected.documents))) throw new Error('Newer writes block compensation; preserve data and review recovery');
      }
      for (const name of MIGRATION_BACKUP_COLLECTIONS) {
        const original = before.collections.find(entry => entry.name === name)!;
        const documents = BSON.deserialize(Buffer.from(original.documents)).documents;
        await target.collection(name).deleteMany({}, { session });
        if (documents.length) await target.collection(name).insertMany(documents, { session });
      }
    });
  } finally { await session.endSession(); }
  const restored = await captureMigrationBackup(target);
  if (before.collections.some(entry => !Buffer.from(entry.documents).equals(Buffer.from(restored.collections.find(c => c.name === entry.name)!.documents)))) throw new Error('Recovery comparison failed');
  return { restored: true, newerWrites: 'refused', indexes: 'retained', productionRecoveryAuthorized: false };
}
