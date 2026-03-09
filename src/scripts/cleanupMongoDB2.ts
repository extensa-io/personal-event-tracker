import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculatePlanAttendees } from '@/lib/plans';
config({ path: '.env.local' });

const PLAN_ID = '69a9fc79ec65fb15d2444595';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI as string, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  if (!plan) { console.log('Plan not found'); await client.close(); return; }
  console.log(`Plan: ${plan.name}`);

  const events = await db.collection('events').find({ _id: { $in: plan.eventIds } }).toArray() as any[];

  // MongoDB attendee docs
  const mongoDocs = await db.collection('attendees').find({
    emails: { $elemMatch: { $regex: '@mongodb\\.com$', $options: 'i' } }
  }).toArray() as any[];
  const mongoIds = new Set(mongoDocs.map((d: any) => d._id.toString()));
  console.log(`MongoDB attendee docs in collection: ${mongoIds.size}`);

  // MongoDB planAttendees
  const mongoPlanAttendees = (plan.planAttendees || []).filter((a: any) =>
    /@mongodb\.com$/i.test(a.email)
  );
  console.log(`MongoDB entries in planAttendees: ${mongoPlanAttendees.length}`);
  for (const a of mongoPlanAttendees) {
    console.log(`  ${a.name} <${a.email}>`);
  }

  // Remove from eventAttendees in each event
  for (const e of events) {
    const before = (e.eventAttendees || []).length;
    const filtered = (e.eventAttendees || []).filter((ea: any) => mongoIds.has(ea.attendeeId.toString()) === false);
    if (filtered.length < before) {
      await db.collection('events').updateOne({ _id: e._id }, { $set: { eventAttendees: filtered } });
      console.log(`✓ Removed ${before - filtered.length} MongoDB refs from "${e.name}"`);
    }
  }

  // Recalculate planAttendees
  console.log('\nRecalculating plan...');
  await recalculatePlanAttendees(PLAN_ID);

  const updated = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  console.log(`✓ Plan now has ${(updated.planAttendees || []).length} attendees`);

  await client.close();
  console.log('✓ Done');
}

main().catch(e => { console.error(e); process.exit(1); });
