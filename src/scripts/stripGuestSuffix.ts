import { config } from 'dotenv';
import { MongoClient } from 'mongodb';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }

const client = new MongoClient(uri);

async function run() {
  await client.connect();
  const db = client.db(DB_NAME);
  const col = db.collection('attendees');

  const affected = await col.find({ name: /\(Guest\)/i }).toArray();
  console.log(`Found ${affected.length} attendees with "(Guest)" in name`);

  let updated = 0;
  for (const doc of affected) {
    const cleaned = doc.name.replace(/\s*\(Guest\)\s*$/i, '').trim();
    await col.updateOne({ _id: doc._id }, { $set: { name: cleaned } });
    console.log(`  "${doc.name}" → "${cleaned}"`);
    updated++;
  }

  console.log(`\nDone. Updated ${updated} records.`);
  await client.close();
}

run().catch(e => { console.error(e); process.exit(1); });
