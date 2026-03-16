import { config } from 'dotenv';
import { MongoClient } from 'mongodb';

config({ path: '.env.local' });

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const affected = await db.collection('attendees')
    .find({ name: { $regex: /\s*\(Guest\)\s*/i } })
    .toArray() as any[];

  console.log(`\nAttendees with "(Guest)" in name: ${affected.length}`);

  let updated = 0;
  for (const a of affected) {
    const cleaned = a.name.replace(/\s*\(Guest\)\s*/gi, '').trim();
    console.log(`  "${a.name}" → "${cleaned}"`);
    await db.collection('attendees').updateOne(
      { _id: a._id },
      { $set: { name: cleaned } }
    );
    updated++;
  }

  console.log(`\n✓ Updated ${updated} records`);
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
