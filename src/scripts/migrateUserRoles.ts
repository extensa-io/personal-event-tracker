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
    const usersCollection = db.collection('users');

    console.log('Starting user role migration...\n');

    // 1. Add role field to all existing users (set to 'viewer' as default)
    console.log('1. Adding role field to existing users...');
    const result = await usersCollection.updateMany(
      { role: { $exists: false } },
      { $set: { role: 'viewer' } }
    );
    console.log(`   ✓ Updated ${result.modifiedCount} users with 'viewer' role`);

    // 2. Create index on email field (for fast lookups)
    console.log('2. Creating index on email field...');
    try {
      await usersCollection.createIndex(
        { email: 1 },
        { unique: true }
      );
      console.log('   ✓ Unique index created on users.email');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Index already exists on users.email');
      } else {
        throw error;
      }
    }

    // 3. Create index on role field (for role-based queries)
    console.log('3. Creating index on role field...');
    try {
      await usersCollection.createIndex({ role: 1 });
      console.log('   ✓ Index created on users.role');
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        console.log('   ℹ Index already exists on users.role');
      } else {
        throw error;
      }
    }

    console.log('\n✓ Migration completed successfully!');
    console.log('\nNext steps:');
    console.log('  1. Run "npm run seed-admin <email>" to promote your first admin');
    console.log('  2. Sign in and access /admin/users to manage other users');
  } catch (error) {
    console.error('Error during migration:', error);
    process.exit(1);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
