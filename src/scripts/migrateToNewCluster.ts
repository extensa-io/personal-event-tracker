/**
 * One-time copy of the whole application database from the old cluster to the
 * new one, renaming the database from `personal_event_tracker` to
 * `personal-event-tracker` on the way.
 *
 *   SOURCE: MONGODB_URI      db personal_event_tracker
 *   TARGET: NEW_MONGODB_URI  db personal-event-tracker
 *
 * Documents keep their _id, so the copy is idempotent: re-running it replaces
 * each document rather than duplicating it. Indexes are recreated from the
 * source definitions. The source is only ever read; nothing is deleted.
 *
 *   npx tsx --env-file=.env.local src/scripts/migrateToNewCluster.ts          # dry run
 *   npx tsx --env-file=.env.local src/scripts/migrateToNewCluster.ts --apply  # copy
 */
import { MongoClient, Document, IndexDescription } from 'mongodb';

const SOURCE_DB = 'personal_event_tracker';
const TARGET_DB = 'personal-event-tracker';
const BATCH = 500;

async function main() {
  const apply = process.argv.includes('--apply');
  const srcUri = process.env.MONGODB_URI;
  const dstUri = process.env.NEW_MONGODB_URI;
  if (!srcUri) throw new Error('MONGODB_URI is not defined');
  if (!dstUri) throw new Error('NEW_MONGODB_URI is not defined');

  const srcClient = new MongoClient(srcUri);
  const dstClient = new MongoClient(dstUri);
  await srcClient.connect();
  await dstClient.connect();

  const src = srcClient.db(SOURCE_DB);
  const dst = dstClient.db(TARGET_DB);

  const collections = (await src.listCollections().toArray())
    .filter(c => c.type !== 'view')
    .map(c => c.name)
    .sort();

  console.log(`${apply ? 'COPYING' : 'DRY RUN'}: ${SOURCE_DB} -> ${TARGET_DB} (${collections.length} collections)\n`);

  const summary: { name: string; source: number; target: number; indexes: number }[] = [];

  for (const name of collections) {
    const sourceCount = await src.collection(name).countDocuments();
    const indexes = (await src.collection(name).indexes())
      .filter(i => i.name !== '_id_')
      .map(({ key, name: indexName, unique, sparse, expireAfterSeconds }) => ({
        key, name: indexName, ...(unique ? { unique } : {}),
        ...(sparse ? { sparse } : {}),
        ...(expireAfterSeconds !== undefined ? { expireAfterSeconds } : {}),
      })) as IndexDescription[];

    if (apply) {
      let copied = 0;
      let batch: Document[] = [];
      const flush = async () => {
        if (batch.length === 0) return;
        await dst.collection(name).bulkWrite(
          batch.map(doc => ({
            replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
          })),
          { ordered: false }
        );
        copied += batch.length;
        batch = [];
      };

      const cursor = src.collection(name).find({});
      for await (const doc of cursor) {
        batch.push(doc);
        if (batch.length >= BATCH) await flush();
      }
      await flush();

      if (indexes.length > 0) await dst.collection(name).createIndexes(indexes);
      console.log(`  ${name.padEnd(20)} copied ${copied}/${sourceCount} docs, ${indexes.length} indexes`);
    } else {
      console.log(`  ${name.padEnd(20)} would copy ${sourceCount} docs, ${indexes.length} indexes`);
    }

    const targetCount = apply ? await dst.collection(name).countDocuments() : 0;
    summary.push({ name, source: sourceCount, target: targetCount, indexes: indexes.length });
  }

  if (apply) {
    console.log('\nVerification:');
    let ok = true;
    for (const s of summary) {
      const match = s.source === s.target;
      if (!match) ok = false;
      console.log(`  ${match ? 'OK  ' : 'FAIL'} ${s.name.padEnd(20)} source=${s.source} target=${s.target}`);
    }
    console.log(ok ? '\nAll collection counts match.' : '\nCOUNT MISMATCH — do not cut over.');
    if (!ok) process.exitCode = 1;
  } else {
    console.log('\nDry run only. Re-run with --apply to copy.');
  }

  await srcClient.close();
  await dstClient.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
