/**
 * Run syncEventBadges on every event that has at least one session with a
 * badge link. Use this to refresh stored stats (badgedAttendees, etc.) after
 * any logic change in badgeSync.ts.
 *
 * Usage: npx tsx src/scripts/resyncAllEvents.ts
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
  const candidates = await db.collection('events').find(
    { 'sessions.badges.link': { $exists: true, $ne: '' } },
    { projection: { _id: 1, name: 1 } }
  ).toArray();

  console.log(`Resyncing ${candidates.length} events with badge links...`);

  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (const e of candidates) {
    const id = e._id.toString();
    try {
      const result = await syncEventBadges(id);
      if (result) {
        console.log(`  ok ${id} — ${e.name} — badgedAttendees=${result.badgedAttendees}, totalBadges=${result.totalBadges}, badgesByAttendees=${result.badgesByAttendees}`);
        ok++;
      } else {
        console.log(`  skip ${id} — ${e.name} — no badge links or skills DB unavailable`);
        skipped++;
      }
    } catch (err) {
      console.error(`  fail ${id} — ${e.name} — ${(err as Error).message}`);
      failed++;
    }
  }

  console.log(`\nDone. synced=${ok}, skipped=${skipped}, failed=${failed}`);
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
