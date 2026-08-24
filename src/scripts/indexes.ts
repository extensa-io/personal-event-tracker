/**
 * Declarative index definitions for the app database.
 *
 * DESIRED below is the source of truth for indexes. The script is idempotent:
 * it creates anything missing and leaves matching indexes alone. Indexes that
 * exist in the database but are not declared here are reported as extras;
 * pass --prune to drop them.
 *
 * `_id_` is implicit and never touched.
 *
 * Only the collections listed in DESIRED are managed. A collection absent from
 * DESIRED is ignored entirely, so adding one here opts it in.
 *
 * Usage:
 *   npm run indexes            # report + create missing
 *   npm run indexes -- --dry   # report only, no writes
 *   npm run indexes -- --prune # also drop undeclared indexes
 */

import { config } from 'dotenv';
import { MongoClient, type IndexSpecification, type CreateIndexesOptions } from 'mongodb';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

interface IndexDef {
  key: IndexSpecification;
  options?: CreateIndexesOptions;
}

/**
 * Note on `events`: `{ period.fiscalYear: 1 }` is deliberately absent. It is a
 * strict prefix of the compound index and so serves no query the compound
 * cannot. `{ period.quarter: 1 }` IS needed, because quarter is the second key
 * of the compound and therefore not a usable prefix.
 */
const DESIRED: Record<string, IndexDef[]> = {
  events: [
    { key: { name: 1 } },
    { key: { 'period.quarter': 1 } },
    { key: { 'period.fiscalYear': 1, 'period.quarter': 1 } },
    { key: { 'period.date': -1 } },
  ],
  /**
   * `emails` is an array, so this is a multikey index: it indexes every element
   * and backs the dedup lookup ({ emails: <addr> }), which was previously a
   * collection scan. Deliberately NOT unique — as of 2026-08-24 there are 40
   * addresses each present on 2 different attendee documents, so a unique build
   * would fail. Make it unique only after those pairs are merged.
   */
  attendees: [{ key: { emails: 1 } }],
  users: [{ key: { email: 1 } }, { key: { role: 1 } }],
};

const dryRun = process.argv.includes('--dry');
const prune = process.argv.includes('--prune');

/** Mongo's default generated name, e.g. { a: 1, b: -1 } -> "a_1_b_-1". */
function indexName(key: IndexSpecification): string {
  return Object.entries(key as Record<string, number>)
    .map(([field, dir]) => `${field}_${dir}`)
    .join('_');
}

async function main() {
  const client = new MongoClient(uri!);
  await client.connect();
  const db = client.db(DB_NAME);
  console.log(`Connected to ${DB_NAME}${dryRun ? ' (dry run)' : ''}\n`);

  for (const [collection, defs] of Object.entries(DESIRED)) {
    console.log(collection);
    const coll = db.collection(collection);
    const existing = await coll.indexes();
    const existingNames = new Set(existing.map((i) => i.name));
    const desiredNames = new Set(defs.map((d) => d.options?.name ?? indexName(d.key)));

    for (const def of defs) {
      const name = def.options?.name ?? indexName(def.key);
      if (existingNames.has(name)) {
        console.log(`  ok       ${name}`);
        continue;
      }
      if (dryRun) {
        console.log(`  missing  ${name}`);
        continue;
      }
      await coll.createIndex(def.key, { name, ...def.options });
      console.log(`  created  ${name}`);
    }

    for (const index of existing) {
      const name = index.name;
      if (!name || name === '_id_' || desiredNames.has(name)) continue;
      if (prune && !dryRun) {
        await coll.dropIndex(name);
        console.log(`  dropped  ${name} (undeclared)`);
      } else {
        console.log(`  extra    ${name} (undeclared; --prune to drop)`);
      }
    }

    console.log();
  }

  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
