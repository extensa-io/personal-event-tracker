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
    // Unique: event names are the human identifier used across reports, and the
    // live index has enforced this since before these definitions existed.
    { key: { name: 1 }, options: { unique: true } },
    { key: { 'period.quarter': 1 } },
    { key: { 'period.fiscalYear': 1, 'period.quarter': 1 } },
    { key: { 'period.date': -1 } },
  ],
  /**
   * `emails` is an array, so this is a unique multikey index: every element is
   * indexed and no address may appear on two attendee documents. It both backs
   * the dedup lookup ({ emails: <addr> }) and enforces the one-person-per-address
   * rule at the database rather than by convention.
   *
   * The partial filter is load-bearing, not an optimisation: an empty or absent
   * `emails` array indexes as a single `undefined` key, so without it only ONE
   * attendee document could ever have no email. Restricting the index to
   * documents holding at least one string keeps those out of it entirely.
   *
   * Duplicates within a single document are fine — the index de-duplicates per
   * document.
   *
   * Every write path is conflict-aware: upsertAttendee retries on E11000, and
   * attachEmailsToAttendee skips addresses another attendee already owns.
   */
  attendees: [{
    key: { emails: 1 },
    options: { unique: true, partialFilterExpression: { emails: { $type: 'string' } } },
  }],
  // Login identity, unique in the live database since before these definitions.
  attendeeIdentityChanges: [
    { key: { idempotencyKey: 1 }, options: { unique: true } },
    { key: { canonicalId: 1, createdAt: -1 } },
  ],
  attendeeReviewAnalysisJobs: [
    { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
    { key: { state: 1, leaseUntil: 1 } },
  ],
  attendeeReviewAnalysisBudgets: [
    { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  ],
  attendeeIdentityReviews: [
    { key: { status: 1, createdAt: -1 } },
    { key: { key: 1, 'case.fingerprint': 1 } },
  ],
  attendeeIdentityDenials: [
    { key: { attendeeIds: 1 } },
    { key: { emails: 1 } },
    { key: { reviewId: 1 }, options: { unique: true } },
  ],
  attendeeIdentities: [
    { key: { sourceKey: 1 }, options: { unique: true } },
    { key: { attendeeId: 1 } },
    { key: { provider: 1, accountId: 1 } },
  ],
  badgeDeliveries: [
    { key: { sourceKey: 1 }, options: { unique: true } },
    { key: { identityId: 1 } },
  ],
  attendeeParticipations: [
    { key: { eventId: 1, attendeeId: 1 }, options: { unique: true } },
    { key: { attendeeId: 1, eventId: 1 } },
  ],
  attendeeAchievements: [
    { key: { attendeeId: 1, definitionKey: 1 }, options: { unique: true } },
    { key: { 'observations.eventId': 1 } },
  ],
  users: [{ key: { email: 1 }, options: { unique: true } }, { key: { role: 1 } }],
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
    // Phase 3 collections may not exist until an explicitly approved migration.
    // A dry run must report them without implicitly creating a collection.
    const exists = await db.listCollections({ name: collection }, { nameOnly: true }).hasNext();
    const existing = exists ? await coll.indexes() : [];
    const desiredNames = new Set(defs.map((d) => d.options?.name ?? indexName(d.key)));

    for (const def of defs) {
      const name = def.options?.name ?? indexName(def.key);
      const live = existing.find((i) => i.name === name);

      if (live) {
        // Matching on name alone would silently ignore a changed option, so
        // compare the ones that alter behaviour. createIndex will not modify an
        // existing index — it errors with IndexOptionsConflict — so drift is
        // resolved by dropping and rebuilding.
        const wantUnique = def.options?.unique === true;
        const hasUnique = live.unique === true;
        const wantFilter = JSON.stringify(def.options?.partialFilterExpression ?? null);
        const hasFilter = JSON.stringify(live.partialFilterExpression ?? null);
        if (wantUnique === hasUnique && wantFilter === hasFilter) {
          console.log(`  ok       ${name}`);
          continue;
        }
        const change = [
          wantUnique !== hasUnique ? `unique: ${hasUnique} -> ${wantUnique}` : null,
          wantFilter !== hasFilter ? `partialFilter: ${hasFilter} -> ${wantFilter}` : null,
        ].filter(Boolean).join(', ');
        if (dryRun) {
          console.log(`  drift    ${name} (${change})`);
          continue;
        }
        await coll.dropIndex(name);
        await coll.createIndex(def.key, { name, ...def.options });
        console.log(`  rebuilt  ${name} (${change})`);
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
