import { config } from 'dotenv';
import { MongoClient } from 'mongodb';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

async function main() {
  const email = process.argv[2];

  if (!email) {
    console.error('Usage: npm run seed-admin <email@mongodb.com>');
    process.exit(1);
  }

  if (!email.endsWith('@mongodb.com')) {
    console.error('Error: Email must be a @mongodb.com address');
    process.exit(1);
  }

  const client = new MongoClient(uri!);

  try {
    await client.connect();
    const db = client.db('personal_event_tracker');
    const usersCollection = db.collection('users');

    console.log(`Promoting ${email} to admin role...\n`);

    const normalizedEmail = email.toLowerCase();
    const user = await usersCollection.findOne({ email: normalizedEmail });

    if (!user) {
      console.log('User not found. Creating new admin user...');
      await usersCollection.insertOne({
        email: normalizedEmail,
        name: email.split('@')[0],
        role: 'admin',
        createdAt: new Date(),
        lastLoginAt: new Date()
      });
      console.log(`✓ Created new admin user: ${email}`);
    } else {
      await usersCollection.updateOne(
        { email: normalizedEmail },
        { $set: { role: 'admin' } }
      );
      console.log(`✓ Promoted existing user to admin: ${email}`);
    }

    console.log('\nAdmin user ready! You can now:');
    console.log('  1. Sign in with this account');
    console.log('  2. Access /admin/users to manage other users');
  } catch (error) {
    console.error('Error creating admin:', error);
    process.exit(1);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
