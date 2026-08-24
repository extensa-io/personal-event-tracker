/**
 * Read-only. For each given event, compares every badge earner in
 * `event.badgedUsers` against the actual attendee list (`eventAttendees`
 * resolved to attendee documents) and classifies them:
 *
 *   attendee earner  — earner email matches an attendee's email
 *   outside earner   — no attendee match; earned via the shared badge link
 *                      (counted in totalBadges but NOT in badgedAttendees)
 *
 * It also reports attendees who earned nothing, and echoes the review queues
 * (`possibleMatches`, `unlinkedEarners`) that badge sync leaves behind.
 *
 * Matching mirrors countAttendeesWithBadges: case-insensitive whole-email
 * intersection, no fuzzy logic, so the numbers here reconcile with the stored
 * badgedAttendees figure rather than offering a second opinion.
 *
 * This script never writes.
 *
 * Usage:
 *   npm run audit-badges                      # the three flagged events
 *   npm run audit-badges -- <id|name> [...]   # specific events
 */

import { config } from 'dotenv';
import { ObjectId } from 'mongodb';

config({ path: '.env.local' });

import { getDb } from '@/lib/db';

import type { IAttendee } from '@/server/models/attendee';
import type { IEvent } from '@/server/models/event';

const DEFAULT_EVENT_IDS = [
  '6a835e0bf2d02d7b60a66778', // Bogotá DevDay 2026
  '6a330d702df41741a75969fe', // Manulife DevDay 2026
  '6a6cc5d9953adbe893793d4e', // RAG - Bancolombia Bootcamp
];

const lower = (s: string) => s.trim().toLowerCase();

async function main() {
  const db = await getDb();
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const targets = args.length ? args : DEFAULT_EVENT_IDS;

  for (const target of targets) {
    const query = ObjectId.isValid(target)
      ? { _id: new ObjectId(target) }
      : { name: target };
    const event = await db.collection<IEvent>('events').findOne(query);

    if (!event) {
      console.log(`\n!! no event matched "${target}"`);
      continue;
    }

    const rows = event.eventAttendees ?? [];
    const attendeeDocs = await db
      .collection<IAttendee>('attendees')
      .find({ _id: { $in: rows.map((r) => new ObjectId(r.attendeeId)) } })
      .toArray();

    // email -> attendee, so an earner matching any of an attendee's addresses resolves
    const attendeeByEmail = new Map<string, IAttendee>();
    for (const a of attendeeDocs) {
      for (const email of a.emails ?? []) attendeeByEmail.set(lower(email), a);
    }

    const badgedUsers = event.badgedUsers ?? [];
    const matched: { earner: string; attendee: string; badges: number }[] = [];
    const outside: { earner: string; emails: string[]; badges: number }[] = [];
    const matchedAttendeeIds = new Set<string>();

    for (const user of badgedUsers) {
      const hit = (user.emails ?? []).map(lower).find((e) => attendeeByEmail.has(e));
      if (hit) {
        const attendee = attendeeByEmail.get(hit)!;
        matchedAttendeeIds.add(attendee._id!.toString());
        matched.push({
          earner: user.name,
          attendee: attendee.name,
          badges: user.badges?.length ?? 0,
        });
      } else {
        outside.push({
          earner: user.name,
          emails: user.emails ?? [],
          badges: user.badges?.length ?? 0,
        });
      }
    }

    const badgesMatched = matched.reduce((n, m) => n + m.badges, 0);
    const badgesOutside = outside.reduce((n, m) => n + m.badges, 0);
    const noBadge = attendeeDocs.filter((a) => !matchedAttendeeIds.has(a._id!.toString()));

    console.log(`\n${'='.repeat(72)}`);
    console.log(event.name);
    console.log('='.repeat(72));
    console.log(`  attendee rows            ${rows.length}`);
    console.log(`  badge earners            ${badgedUsers.length}`);
    console.log(`  -- of whom attendees     ${matched.length}  (${badgesMatched} badges)`);
    console.log(`  -- of whom outside       ${outside.length}  (${badgesOutside} badges)`);
    // Earner records and attendees are not 1:1 — two earner rows can resolve to
    // one attendee — so badgedAttendees compares against the distinct attendees.
    console.log(`  distinct badged attendees ${matchedAttendeeIds.size}`);
    console.log(`  attendees with no badge  ${noBadge.length}`);
    console.log(`\n  stored report.attendees:`);
    console.log(`    total              ${event.report?.attendees?.total ?? 0}`);
    console.log(`    badgedAttendees    ${event.report?.attendees?.badgedAttendees ?? 0}   (recomputed: ${matchedAttendeeIds.size})`);
    console.log(`    badgesByAttendees  ${event.report?.attendees?.badgesByAttendees ?? 0}   (recomputed: ${badgesMatched})`);
    console.log(`    totalBadges        ${event.report?.attendees?.totalBadges ?? 0}   (matched + outside: ${badgesMatched + badgesOutside})`);
    console.log(`  review queues: possibleMatches=${event.possibleMatches?.length ?? 0}, unlinkedEarners=${event.unlinkedEarners?.length ?? 0}`);

    if (outside.length) {
      console.log(`\n  OUTSIDE EARNERS — badge link used by non-attendees (${outside.length}):`);
      for (const o of outside) {
        console.log(`    ${o.earner}  <${o.emails.join(', ')}>  ${o.badges} badge(s)`);
      }
    }

    if (noBadge.length) {
      console.log(`\n  ATTENDEES WITH NO BADGE (${noBadge.length}):`);
      for (const a of noBadge) {
        console.log(`    ${a.name}  <${(a.emails ?? []).join(', ')}>`);
      }
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
