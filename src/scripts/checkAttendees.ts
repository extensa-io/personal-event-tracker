import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

const client = new MongoClient(process.env.MONGODB_URI!);

async function run() {
  await client.connect();
  const db = client.db('personal_event_tracker');

  // List all collections
  const cols = await db.listCollections().toArray();
  console.log('Collections:', cols.map(c => c.name));

  // Check attendees
  const attendeeCount = await db.collection('attendees').countDocuments();
  console.log(`Attendees total: ${attendeeCount}`);

  // Check the event
  const event = await db.collection('events').findOne({ _id: new ObjectId('69bc57ddedb475f35e6e9419') });
  if (event) {
    console.log(`Event: ${event.name}`);
    console.log(`eventAttendees count: ${event.eventAttendees?.length ?? 0}`);
    console.log(`zoomStats: ${JSON.stringify(event.zoomStats)}`);
  } else {
    console.log('Event not found');
  }

  await client.close();
}

run().catch(e => { console.error(e); process.exit(1); });
