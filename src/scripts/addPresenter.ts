/**
 * Add (or reactivate) a single presenter in the `presenters` collection.
 *
 * Usage:
 *   npx tsx src/scripts/addPresenter.ts "Javier Camacho" "Solutions Architect"
 *
 * Idempotent: an existing active presenter is left untouched (role is reported,
 * not overwritten); a soft-deleted one is reactivated.
 */

import { config } from 'dotenv';
import { MongoClient } from 'mongodb';
import { PresenterRole } from '../server/models/enums';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const [name, role] = process.argv.slice(2);

if (!name || !role) {
  console.error('Usage: npx tsx src/scripts/addPresenter.ts "<name>" "<role>"');
  process.exit(1);
}

const validRoles = Object.values(PresenterRole) as string[];
if (!validRoles.includes(role)) {
  console.error(`Invalid role "${role}". Valid values: ${validRoles.join(', ')}`);
  process.exit(1);
}

async function main() {
  const client = new MongoClient(uri!);
  try {
    await client.connect();
    const presenters = client.db(DB_NAME).collection('presenters');

    const existing = await presenters.findOne({ name });
    if (existing) {
      if (!existing.isActive) {
        await presenters.updateOne({ _id: existing._id }, { $set: { isActive: true, role } });
        console.log(`ok    reactivated "${name}" (${role})`);
      } else {
        console.log(`skip  already exists "${name}" (${existing.role})`);
      }
      return;
    }

    const result = await presenters.insertOne({
      name,
      role,
      isActive: true,
      createdAt: new Date(),
    });
    console.log(`ok    inserted "${name}" (${role}) _id=${result.insertedId}`);
  } finally {
    await client.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
