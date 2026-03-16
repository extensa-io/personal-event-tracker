import { config } from 'dotenv';
config({ path: '.env.local' });
import { MongoClient, ObjectId } from 'mongodb';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');
  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId('69b858f4c48aff8f3bd7b0b1') });
  const pa = (plan?.planAttendees ?? []) as { name: string; score: number; badges: string[]; eventIds: unknown[] }[];
  console.log('count:', pa.length);
  console.log('missing score:', pa.filter(a => a.score === undefined).length);
  console.log('top 5:');
  pa.sort((a, b) => b.score - a.score).slice(0, 5).forEach(a =>
    console.log(`  ${a.name} | score: ${a.score} | badges: ${a.badges.length} | events: ${a.eventIds.length}`)
  );
  await client.close();
  process.exit(0);
}
main().catch(err => { console.error(err); process.exit(1); });
