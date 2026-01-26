import { config } from 'dotenv';
import { MongoClient } from 'mongodb';

config({ path: '.env.local' });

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

    const email = 'nestor.daza@mongodb.com';

    const existing = await db.collection('users').findOne({ email });
    if (existing) {
      console.log('User already exists:', email);
      return;
    }

    await db.collection('users').insertOne({
      email,
      name: 'Nestor Daza',
      createdAt: new Date(),
      lastLoginAt: new Date(),
    });

    console.log('User created successfully!');
    console.log('Email:', email);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
