/**
 * Backfill: for every event with badge earners but no attendee roster,
 * materialize the earners as attendees via syncEventBadges.
 *
 * Safe to re-run. Events that already have a roster are skipped (the
 * materialization branch in badgeSync.ts only fires when eventAttendees is empty).
 *
 * Usage: npx tsx src/scripts/backfillBadgeAttendees.ts
 */

import { config } from 'dotenv';

config({ path: '.env.local' });

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

async function main() {
  const { getDb } = await import('@/lib/db');
  const { syncEventBadges } = await import('@/lib/badgeSync');

  const db = await getDb();
  const candidates = await db.collection('events').find({
    'badgedUsers.0': { $exists: true },
    $or: [
      { eventAttendees: { $exists: false } },
      { eventAttendees: { $size: 0 } },
    ],
  }, { projection: { _id: 1, name: 1 } }).toArray();

  console.log(`Found ${candidates.length} events with earners but no roster.`);
  candidates.forEach(e => console.log(`  - ${e._id} ${e.name}`));

  if (candidates.length === 0) {
    console.log('Nothing to backfill.');
    process.exit(0);
  }

  let ok = 0;
  let failed = 0;
  for (const e of candidates) {
    const id = e._id.toString();
    try {
      const result = await syncEventBadges(id);
      if (result) {
        console.log(`  ok ${id} — badgedAttendees=${result.badgedAttendees}, totalBadges=${result.totalBadges}`);
        ok++;
      } else {
        console.log(`  skip ${id} — no badge links or skills DB unavailable`);
      }
    } catch (err) {
      console.error(`  fail ${id} — ${(err as Error).message}`);
      failed++;
    }
  }

  console.log(`\nDone. synced=${ok}, failed=${failed}`);
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
