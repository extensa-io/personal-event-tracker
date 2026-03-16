import { config } from 'dotenv';
import { MongoClient } from 'mongodb';

config({ path: '.env.local' });

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plans = await db.collection('enablementPlans').find().toArray() as any[];
  let totalFixed = 0;

  for (const plan of plans) {
    const attendees: any[] = plan.planAttendees || [];
    const dirty = attendees.filter(a => /\(Guest\)/i.test(a.name));
    if (!dirty.length) continue;

    const updated = attendees.map(a => ({
      ...a,
      name: a.name.replace(/\s*\(Guest\)\s*/gi, '').trim(),
    }));

    await db.collection('enablementPlans').updateOne(
      { _id: plan._id },
      { $set: { planAttendees: updated } }
    );

    console.log(`  Plan "${plan.name}": fixed ${dirty.length} names`);
    totalFixed += dirty.length;
  }

  console.log(`\n✓ Fixed ${totalFixed} planAttendee names across ${plans.length} plans`);
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
