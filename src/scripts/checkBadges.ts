import { config } from 'dotenv';
config({ path: '.env.local' });
import { MongoClient, ObjectId } from 'mongodb';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');
  const event = await db.collection('events').findOne({ _id: new ObjectId('69b84dba0a93674b5f991992') });
  console.log('report.attendees:', JSON.stringify(event?.report?.attendees, null, 2));
  console.log('eventAttendees length:', event?.eventAttendees?.length);
  await client.close();
  process.exit(0);
}
main().catch(err => { console.error(err); process.exit(1); });
