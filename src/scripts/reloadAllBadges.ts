/**
 * Reloads badge data for every event that has badge links in its sessions,
 * recalculates engagement / badged counts, and refreshes related plans.
 *
 * Usage:  npx ts-node -r tsconfig-paths/register src/scripts/reloadAllBadges.ts
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { getBadgeStatsByUrls } from '@/server/repositories/skillsRepository';
import {
  recalculateEngagementFromBadges,
  countBadgesFromAttendees,
} from '@/server/repositories/attendeeRepository';
import { recalculatePlansForEvent } from '@/lib/plans';
import { IEvent } from '@/server/models/event';

config({ path: '.env.local' });

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const events = await db.collection<IEvent>('events').find().toArray();
  console.log(`\nProcessing ${events.length} events...\n`);

  const processedEventIds: string[] = [];
  let skipped = 0;

  for (const event of events) {
    const id = event._id!.toString();

    // Collect all badge links from sessions
    const badgeLinks: { name: string; link: string }[] = [];
    for (const session of event.sessions ?? []) {
      for (const badge of session.badges ?? []) {
        if (badge.link) {
          badgeLinks.push({ name: badge.name, link: badge.link });
        }
      }
    }

    if (badgeLinks.length === 0) {
      console.log(`  skip  ${event.name}  (no badge links)`);
      skipped++;
      continue;
    }

    console.log(`  reload  ${event.name}  (${badgeLinks.length} badge link(s))`);

    let badgeStats: Awaited<ReturnType<typeof getBadgeStatsByUrls>>;
    try {
      badgeStats = await getBadgeStatsByUrls(badgeLinks);
    } catch (err) {
      console.error(`    ERROR fetching badge stats: ${err}`);
      continue;
    }

    const { badges: freshBadges, badgedUsers } = badgeStats;

    // Build updated sessions with refreshed badge names + totalEarned
    const badgeLookup = new Map(freshBadges.map(b => [b.link, b]));
    const updatedSessions = (event.sessions ?? []).map(session => ({
      ...session,
      badges: (session.badges ?? []).map(badge => {
        const fresh = badge.link ? badgeLookup.get(badge.link) : undefined;
        return fresh
          ? { ...badge, name: fresh.name, totalEarned: fresh.totalEarned }
          : badge;
      }),
    }));

    // Recalculate engagement and badged counts if in-person event with attendees
    const ea = event.eventAttendees ?? [];
    const isInPerson = !event.location?.virtual && !event.zoomStats;
    let updatedEventAttendees = ea;

    if (ea.length > 0 && badgedUsers.length > 0 && isInPerson) {
      updatedEventAttendees = await recalculateEngagementFromBadges(ea, badgedUsers);
    }

    const badgedCount =
      ea.length > 0
        ? updatedEventAttendees.filter(a => a.engagement === 'premium').length
        : badgedUsers.length;

    const badgesFromAttendees =
      ea.length > 0
        ? await countBadgesFromAttendees(ea, badgedUsers)
        : 0;

    const totalBadges = freshBadges.reduce((s, b) => s + b.totalEarned, 0);

    const $set: Record<string, unknown> = {
      badgedUsers,
      sessions: updatedSessions,
      'report.attendees.badged': badgedCount,
      'report.attendees.badges': totalBadges,
      'report.attendees.badgesFromAttendees': badgesFromAttendees,
    };

    if (isInPerson && ea.length > 0) {
      $set['eventAttendees'] = updatedEventAttendees;
    }

    await db.collection('events').updateOne({ _id: new ObjectId(id) }, { $set });
    processedEventIds.push(id);
    console.log(
      `    → ${badgedUsers.length} badged users, ${badgedCount} badged attendees, ${badgesFromAttendees} badges from attendees, ${totalBadges} total badges`
    );
  }

  // Recalculate plans for every processed event
  if (processedEventIds.length > 0) {
    console.log(`\nRecalculating plans for ${processedEventIds.length} processed event(s)...`);
    for (const id of processedEventIds) {
      await recalculatePlansForEvent(id);
    }
  }

  console.log(`\n${'─'.repeat(50)}`);
  console.log(`Events total     : ${events.length}`);
  console.log(`Events processed : ${processedEventIds.length}`);
  console.log(`Events skipped   : ${skipped}`);
  console.log(`${'─'.repeat(50)}\n`);

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
