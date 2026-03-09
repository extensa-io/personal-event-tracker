import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
config({ path: '.env.local' });
async function main() {
  const client = new MongoClient(process.env.MONGODB_URI as string);
  await client.connect();
  const db = client.db('personal_event_tracker');
  const e = await db.collection('events').findOne({ _id: new ObjectId('69aa06191e621fe805ad9cf0') }) as any;
  console.log(JSON.stringify({ name: e?.name, date: e?.period?.date, virtual: e?.location?.virtual, attendees: e?.eventAttendees?.length ?? 0, nps: e?.report?.nps, csat: e?.report?.csat }, null, 2));
  await client.close();
}
main().catch(console.error);
