import { config } from 'dotenv';
import { MongoClient } from 'mongodb';
import { createHash, randomBytes } from 'crypto';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

async function main() {
  const name = process.argv[2] || 'default';
  const client = new MongoClient(uri!);

  try {
    await client.connect();
    const db = client.db(DB_NAME);

    const key = randomBytes(32).toString('hex');
    const keyHash = createHash('sha256').update(key).digest('hex');

    await db.collection('apiKeys').insertOne({
      name,
      keyHash,
      createdAt: new Date(),
      isActive: true,
    });

    console.log('API Key created successfully!');
    console.log('Name:', name);
    console.log('Key:', key);
    console.log('\nSave this key securely - it cannot be retrieved later.');
  } finally {
    await client.close();
  }
}

main().catch(console.error);
