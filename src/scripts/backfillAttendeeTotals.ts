/**
 * Recomputes `event.report.attendees.total` for every event using the single
 * rule in src/lib/attendeeTotals.ts, and normalises attendee rows that carry no
 * engagement tier.
 *
 * ── Tier normalisation ──────────────────────────────────────────────────────
 * Some legacy rows have no `engagement` value. A missing tier cannot be
 * distinguished from a genuine `low` (joined for under half the session, earned
 * no badge), and the Zoom per-participant percentages are not retained after
 * import, so the original tier is not recoverable. They are written as `low`,
 * which is the conservative reading: they do NOT count toward a virtual total.
 * If that is wrong for a given event, re-importing its Zoom CSV restores real
 * tiers and a later badge sync recomputes `total` automatically.
 *
 * Plans are not recalculated: `total` is read live by the plan pages and is not
 * denormalised into plan documents.
 *
 * Usage:
 *   npm run backfill-totals            # dry run, writes nothing
 *   npm run backfill-totals -- --apply # write
 */

import { config } from 'dotenv';

config({ path: '.env.local' });

import { getDb } from '@/lib/db';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';

const apply = process.argv.includes('--apply');

import type { IEvent } from '@/server/models/event';

function sourceOf(event: IEvent): string {
  if (event.report?.attendees?.totalIsManual) return 'manual';
  if (!event.eventAttendees?.length) return 'badges (no roster)';
  if (!event.location?.virtual) return 'check-ins';
  if (event.zoomStats) return 'zoom tiers';
  return 'badges (no zoom)';
}

/**
 * An event with a non-zero total but no roster and no badge earners can only
 * have been hand-entered — there has never been anything to derive it from.
 * Marking it migrates those legacy values onto the explicit flag, after which
 * they are protected by intent rather than by the absence of data.
 */
function shouldMarkManual(event: IEvent): boolean {
  if (event.report?.attendees?.totalIsManual) return false;
  const hasRoster = (event.eventAttendees?.length ?? 0) > 0;
  const hasEarners = (event.badgedUsers?.length ?? 0) > 0;
  return !hasRoster && !hasEarners && (event.report?.attendees?.total ?? 0) > 0;
}

async function main() {
  const db = await getDb();
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} — recompute report.attendees.total\n`);

  const events = await db.collection<IEvent>('events').find({}).toArray();

  let changed = 0;
  let tiersFixed = 0;
  let marked = 0;
  const bySource = new Map<string, number>();

  for (const event of events) {
    const rows = event.eventAttendees ?? [];
    const missing = rows.filter(r => !r.engagement).length;

    const normalised = missing > 0
      ? rows.map(r => (r.engagement ? r : { ...r, engagement: 'low' as const }))
      : rows;

    const markManual = shouldMarkManual(event);
    const badgedAttendees = event.report?.attendees?.badgedAttendees ?? 0;
    const total = resolveAttendeeTotal({
      virtual: !!event.location?.virtual,
      hasZoomStats: !!event.zoomStats,
      eventAttendees: normalised,
      badgedAttendees,
      currentTotal: event.report?.attendees?.total,
      totalIsManual: event.report?.attendees?.totalIsManual || markManual,
    });

    const oldTotal = event.report?.attendees?.total ?? 0;
    const source = markManual ? 'manual (migrated)' : sourceOf(event);
    bySource.set(source, (bySource.get(source) ?? 0) + 1);

    if (total === oldTotal && missing === 0 && !markManual) continue;

    changed++;
    tiersFixed += missing;
    if (markManual) marked++;

    const delta = total - oldTotal;
    console.log(
      `${event.name}\n` +
      `   total ${String(oldTotal).padStart(5)} -> ${String(total).padStart(5)}` +
      `  (${delta > 0 ? '+' : ''}${delta})   rows=${rows.length} badged=${badgedAttendees}  [${source}]` +
      (markManual ? `\n   marking totalIsManual — no roster and no badge earners to derive from` : '') +
      (missing > 0 ? `\n   normalised ${missing} row(s) with no engagement tier -> low` : '')
    );

    if (apply) {
      const set: Record<string, unknown> = { 'report.attendees.total': total };
      if (markManual) set['report.attendees.totalIsManual'] = true;
      if (missing > 0) set.eventAttendees = normalised;
      await db.collection<IEvent>('events').updateOne({ _id: event._id }, { $set: set });
    }
  }

  console.log(
    `\n${changed} of ${events.length} events changed, ${tiersFixed} untiered rows normalised, ` +
    `${marked} marked as hand-entered`
  );
  console.log('\nsource breakdown:');
  for (const [source, n] of [...bySource].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${source.padEnd(20)} ${n}`);
  }
  console.log(apply ? '\nDone.' : '\nDry run complete. Nothing written. Re-run with --apply.');
}

main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
