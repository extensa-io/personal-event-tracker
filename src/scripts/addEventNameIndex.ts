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

    console.log('Creating unique index on event name field...');

    await db.collection('events').createIndex(
      { name: 1 },
      { unique: true }
    );

    console.log('✓ Unique index created successfully on events.name field');
    console.log('\nThis ensures that event names are unique across the database.');
  } catch (error) {
    if (error instanceof Error && error.message.includes('E11000')) {
      console.error('\n✗ Error: Duplicate event names exist in the database.');
      console.error('Please remove or rename duplicate events before adding the unique index.');
    } else {
      console.error('Error creating index:', error);
    }
    process.exit(1);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
