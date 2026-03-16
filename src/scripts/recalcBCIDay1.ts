/**
 * Recalculates attendee engagement and badged count for BCI Day 1
 * (event 69b84da9db5bba4f8d1c9f09) based on current badgedUsers.
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculatePlansForEvent } from '@/lib/plans';
import { recalculateEngagementFromBadges } from '@/server/repositories/attendeeRepository';
import { IEvent } from '@/server/models/event';

config({ path: '.env.local' });

const EVENT_ID = '69b84da9db5bba4f8d1c9f09';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(EVENT_ID) });
  if (!event) throw new Error('Event not found');

  console.log(`Event: ${event.name}`);
  console.log(`  eventAttendees : ${event.eventAttendees?.length ?? 0}`);
  console.log(`  badgedUsers    : ${event.badgedUsers?.length ?? 0}`);
  console.log(`  badged (before): ${event.report?.attendees?.badged ?? 0}`);

  if (!event.eventAttendees?.length || !event.badgedUsers?.length) {
    console.log('Nothing to recalculate.');
    await client.close();
    return;
  }

  const updatedAttendees = await recalculateEngagementFromBadges(event.eventAttendees, event.badgedUsers);
  const badgedCount = updatedAttendees.filter(a => a.engagement === 'premium').length;

  await db.collection('events').updateOne(
    { _id: new ObjectId(EVENT_ID) },
    {
      $set: {
        eventAttendees: updatedAttendees,
        'report.attendees.badged': badgedCount,
      },
    }
  );

  console.log(`  badged (after) : ${badgedCount}`);
  console.log(`  premium        : ${badgedCount}`);
  console.log(`  meaningful     : ${updatedAttendees.length - badgedCount}`);

  await recalculatePlansForEvent(EVENT_ID);
  console.log('Plans recalculated. Done.');

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
