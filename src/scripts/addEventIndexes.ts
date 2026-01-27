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
    const eventsCollection = db.collection('events');

    console.log('Creating indexes on events collection...\n');

    // 1. Unique index on event name (for duplicate prevention)
    console.log('1. Creating unique index on event name...');
    try {
      await eventsCollection.createIndex(
        { name: 1 },
        { unique: true }
      );
      console.log('   ✓ Unique index created on events.name');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Index already exists on events.name');
      } else {
        throw error;
      }
    }

    // 2. Index on period.fiscalYear (for fiscal year filtering)
    console.log('2. Creating index on period.fiscalYear...');
    try {
      await eventsCollection.createIndex(
        { 'period.fiscalYear': 1 }
      );
      console.log('   ✓ Index created on events.period.fiscalYear');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Index already exists on events.period.fiscalYear');
      } else {
        throw error;
      }
    }

    // 3. Index on period.quarter (for quarter filtering)
    console.log('3. Creating index on period.quarter...');
    try {
      await eventsCollection.createIndex(
        { 'period.quarter': 1 }
      );
      console.log('   ✓ Index created on events.period.quarter');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Index already exists on events.period.quarter');
      } else {
        throw error;
      }
    }

    // 4. Compound index on fiscalYear and quarter (for combined filtering - most common query)
    console.log('4. Creating compound index on period.fiscalYear + period.quarter...');
    try {
      await eventsCollection.createIndex(
        { 'period.fiscalYear': 1, 'period.quarter': 1 }
      );
      console.log('   ✓ Compound index created on events.period.fiscalYear + period.quarter');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Compound index already exists');
      } else {
        throw error;
      }
    }

    // 5. Index on period.date (for sorting by date)
    console.log('5. Creating index on period.date...');
    try {
      await eventsCollection.createIndex(
        { 'period.date': -1 }
      );
      console.log('   ✓ Index created on events.period.date (descending)');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Index already exists on events.period.date');
      } else {
        throw error;
      }
    }

    console.log('\n✓ All indexes created successfully!');
    console.log('\nIndexes optimize queries for:');
    console.log('  - Event name uniqueness validation');
    console.log('  - Filtering by fiscal year');
    console.log('  - Filtering by quarter');
    console.log('  - Combined fiscal year + quarter filtering (Stats page)');
    console.log('  - Sorting events by date');
  } catch (error) {
    if (error instanceof Error && error.message.includes('E11000')) {
      console.error('\n✗ Error: Duplicate event names exist in the database.');
      console.error('Please remove or rename duplicate events before adding the unique index.');
    } else {
      console.error('Error creating indexes:', error);
    }
    process.exit(1);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
