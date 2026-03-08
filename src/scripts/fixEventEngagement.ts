import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const eventId = process.argv[2];
const tier = (process.argv[3] || 'premium') as 'premium' | 'meaningful' | 'low' | 'registered';

if (!eventId) {
  console.error('Usage: npx ts-node src/scripts/fixEventEngagement.ts <eventId> [tier]');
  process.exit(1);
}

async function main() {
  const client = new MongoClient(uri!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
  if (!event) {
    console.error(`Event ${eventId} not found`);
    await client.close();
    process.exit(1);
  }

  const attendees: { attendeeId: ObjectId; engagement: string }[] = event.eventAttendees || [];
  console.log(`Found ${attendees.length} attendees in event "${event.name}"`);

  const updated = attendees.map(a => ({ ...a, engagement: tier }));

  await db.collection('events').updateOne(
    { _id: new ObjectId(eventId) },
    { $set: { eventAttendees: updated } }
  );

  console.log(`Set all ${attendees.length} attendees to "${tier}" engagement.`);
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
