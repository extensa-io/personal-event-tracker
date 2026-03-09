import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { getAllPlans } from '@/lib/plans';
import { recalculatePlanAttendees } from '@/lib/plans';
config({ path: '.env.local' });

function toTitleCase(name: string): string {
  return name.trim().replace(/\S+/g, word => word[0].toUpperCase() + word.slice(1).toLowerCase());
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI as string, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  // ── 1. Fix attendees collection ───────────────────────────────────────────────
  const attendees = await db.collection('attendees').find({}).toArray() as any[];
  let fixedAttendees = 0;
  for (const a of attendees) {
    const normalized = toTitleCase(a.name || '');
    if (normalized && normalized !== a.name) {
      await db.collection('attendees').updateOne({ _id: a._id }, { $set: { name: normalized } });
      fixedAttendees++;
    }
  }
  console.log(`✓ Attendees: ${fixedAttendees}/${attendees.length} names normalized`);

  // ── 2. Fix badgedUsers names in events ────────────────────────────────────────
  const events = await db.collection('events').find({}).toArray() as any[];
  let fixedEvents = 0;
  for (const e of events) {
    if (!e.badgedUsers?.length) continue;
    let changed = false;
    const updated = e.badgedUsers.map((bu: any) => {
      const normalized = toTitleCase(bu.name || '');
      if (normalized && normalized !== bu.name) {
        changed = true;
        return { ...bu, name: normalized };
      }
      return bu;
    });
    if (changed) {
      await db.collection('events').updateOne({ _id: e._id }, { $set: { badgedUsers: updated } });
      fixedEvents++;
    }
  }
  console.log(`✓ Events with badgedUsers fixed: ${fixedEvents}/${events.length}`);

  // ── 3. Recalculate all plans (updates denormalized planAttendees.name) ─────────
  const plans = await db.collection('enablementPlans').find({}).toArray() as any[];
  console.log(`\nRecalculating ${plans.length} plans...`);
  for (const plan of plans) {
    await recalculatePlanAttendees(plan._id.toString());
    console.log(`  ✓ ${plan.name}`);
  }

  await client.close();
  console.log('\n✓ Done');
}

main().catch(e => { console.error(e); process.exit(1); });
