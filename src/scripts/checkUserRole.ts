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
    console.error('Usage: npx tsx src/scripts/checkUserRole.ts <email>');
    process.exit(1);
  }

  const client = new MongoClient(uri!);

  try {
    await client.connect();
    const db = client.db('personal_event_tracker');
    const usersCollection = db.collection('users');

    console.log(`\nChecking user: ${email}\n`);

    const user = await usersCollection.findOne({ email: email.toLowerCase() });

    if (!user) {
      console.log('❌ User not found in database');
      console.log('\nTo create this user as an admin, run:');
      console.log(`  npm run seed-admin ${email}`);
    } else {
      console.log('✓ User found:');
      console.log(`  Email: ${user.email}`);
      console.log(`  Name: ${user.name}`);
      console.log(`  Role: ${user.role || 'NO ROLE SET'}`);
      console.log(`  Created: ${user.createdAt}`);
      console.log(`  Last Login: ${user.lastLoginAt}`);

      if (!user.role) {
        console.log('\n⚠️  User has no role! Run migration:');
        console.log('  npm run migrate-roles');
      } else if (user.role !== 'admin') {
        console.log(`\n⚠️  User is ${user.role}, not admin. To promote:`);
        console.log(`  npm run seed-admin ${email}`);
      } else {
        console.log('\n✓ User is an admin!');
      }
    }
  } catch (error) {
    console.error('Error checking user:', error);
    process.exit(1);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
