import { MongoClient } from 'mongodb';
import { DEFAULT_PRESENTATIONS } from '../server/models/presentation';

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

async function main() {
  const client = new MongoClient(uri!);

  try {
    await client.connect();
    const db = client.db('personal_event_tracker');
    const collection = db.collection('presentations');

    let created = 0;
    let existing = 0;

    for (const name of DEFAULT_PRESENTATIONS) {
      const exists = await collection.findOne({ name });
      if (!exists) {
        await collection.insertOne({
          name,
          isActive: true,
          createdAt: new Date(),
        });
        created++;
        console.log(`Created: ${name}`);
      } else {
        existing++;
      }
    }

    console.log('\nSeed complete!');
    console.log(`Created: ${created} presentations`);
    console.log(`Already existed: ${existing} presentations`);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
