import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const client = new MongoClient(process.env.MONGODB_URI!);

async function run() {
  await client.connect();
  const db = client.db(DB_NAME);
  const event = await db.collection('events').findOne({ _id: new ObjectId('69bc57ddedb475f35e6e9419') });
  if (event) {
    console.log('duration:', JSON.stringify(event.duration));
    console.log('zoomStats:', JSON.stringify(event.zoomStats));
  }
  await client.close();
}

run().catch(e => { console.error(e); process.exit(1); });
