/**
 * Audits every event for stat inconsistencies introduced by the recent
 * badged-count fix, then repairs and recalculates plans as needed.
 *
 * Checks:
 *  1. report.attendees.badged  — must equal the # of eventAttendees whose
 *                                email is in badgedUsers (intersection), not
 *                                the raw badgedUsers.length
 *  2. report.attendees.total   — must equal eventAttendees.length
 *  3. eventAttendees engagement — each must be 'premium' iff their email is
 *                                 in badgedUsers, 'meaningful' otherwise
 *                                 (only checked for in-person events without
 *                                 zoomStats, where we control engagement)
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculateEngagementFromBadges, countBadgesFromAttendees } from '@/server/repositories/attendeeRepository';
import { recalculatePlansForEvent } from '@/lib/plans';
import { IEvent, IEventAttendee } from '@/server/models/event';
import { IAttendee } from '@/server/models/attendee';

config({ path: '.env.local' });

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const events = await db.collection<IEvent>('events').find().toArray();
  console.log(`\nAuditing ${events.length} events...\n`);

  const fixedEventIds: string[] = [];

  for (const event of events) {
    const id = event._id!.toString();
    const name = event.name;
    const ea = event.eventAttendees ?? [];
    const bu = event.badgedUsers ?? [];
    const isInPerson = !event.location?.virtual && !event.zoomStats;

    const currentTotal             = event.report?.attendees?.total             ?? 0;
    const currentBadged            = event.report?.attendees?.badged            ?? 0;
    const currentBadgesFromAttendees = event.report?.attendees?.badgesFromAttendees ?? null;

    // --- expected total ---
    const expectedTotal = ea.length;

    // --- expected badged (intersection) ---
    let expectedBadged = currentBadged; // default: leave unchanged if no attendees
    let expectedEngagements: IEventAttendee[] | null = null;

    if (ea.length > 0 && bu.length > 0) {
      const recalculated = await recalculateEngagementFromBadges(ea, bu);
      expectedBadged = recalculated.filter(a => a.engagement === 'premium').length;
      if (isInPerson) expectedEngagements = recalculated;
    } else if (ea.length > 0 && bu.length === 0) {
      expectedBadged = 0;
    }

    // --- expected badgesFromAttendees ---
    const expectedBadgesFromAttendees = await countBadgesFromAttendees(ea, bu);

    // --- detect drift ---
    const totalDrift                   = ea.length > 0 && currentTotal             !== expectedTotal;
    const badgedDrift                  = ea.length > 0 && currentBadged            !== expectedBadged;
    const badgesFromAttendeesDrift     = ea.length > 0 && currentBadgesFromAttendees !== expectedBadgesFromAttendees;

    // Engagement drift: check if any attendee has wrong engagement level
    let engagementDrift = false;
    if (expectedEngagements) {
      const expectedMap = new Map(expectedEngagements.map(a => [a.attendeeId.toString(), a.engagement]));
      engagementDrift = ea.some(a => expectedMap.get(a.attendeeId.toString()) !== a.engagement);
    }

    const hasDrift = totalDrift || badgedDrift || engagementDrift || badgesFromAttendeesDrift;

    if (!hasDrift) {
      console.log(`  ✓  ${name}`);
      continue;
    }

    // --- report what's wrong ---
    console.log(`  ✗  ${name}`);
    if (totalDrift)                console.log(`       total:                ${currentTotal} → ${expectedTotal}`);
    if (badgedDrift)               console.log(`       badged:               ${currentBadged} → ${expectedBadged}`);
    if (badgesFromAttendeesDrift)  console.log(`       badgesFromAttendees:  ${currentBadgesFromAttendees ?? 'null'} → ${expectedBadgesFromAttendees}`);
    if (engagementDrift)           console.log(`       engagement:           recalculating`);

    // --- apply fix ---
    const $set: Record<string, unknown> = {};
    if (totalDrift)               $set['report.attendees.total']               = expectedTotal;
    if (badgedDrift)              $set['report.attendees.badged']              = expectedBadged;
    if (badgesFromAttendeesDrift) $set['report.attendees.badgesFromAttendees'] = expectedBadgesFromAttendees;
    if (engagementDrift && expectedEngagements) $set['eventAttendees'] = expectedEngagements;

    await db.collection('events').updateOne({ _id: new ObjectId(id) }, { $set });
    fixedEventIds.push(id);
  }

  // --- recalculate plans for every fixed event ---
  if (fixedEventIds.length > 0) {
    console.log(`\nRecalculating plans for ${fixedEventIds.length} fixed event(s)...`);
    for (const id of fixedEventIds) {
      await recalculatePlansForEvent(id);
    }
  }

  console.log(`\n${'─'.repeat(50)}`);
  console.log(`Events audited : ${events.length}`);
  console.log(`Events fixed   : ${fixedEventIds.length}`);
  console.log(`${'─'.repeat(50)}\n`);

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
