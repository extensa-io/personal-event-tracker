import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculatePlanAttendees } from '@/lib/plans';
config({ path: '.env.local' });

const PLAN_ID = '69a9fc79ec65fb15d2444595';

async function mergeByEmails(
  db: any,
  events: any[],
  keepEmail: string,
  dropEmail: string,
  canonicalName: string
) {
  const keep = await db.collection('attendees').findOne({ emails: keepEmail }) as any;
  const drop = await db.collection('attendees').findOne({ emails: dropEmail }) as any;

  if (!keep) { console.log(`  ⚠ Keep email not found: ${keepEmail}`); return; }
  if (!drop) { console.log(`  ⚠ Drop email not found: ${dropEmail}`); return; }
  if (keep._id.toString() === drop._id.toString()) { console.log(`  Already same doc: ${keepEmail}`); return; }

  console.log(`  Keep: ${keep._id} "${keep.name}" [${keep.emails.join(', ')}]`);
  console.log(`  Drop: ${drop._id} "${drop.name}" [${drop.emails.join(', ')}]`);

  // Merge emails into keep
  const allEmails = [...new Set([...keep.emails, ...drop.emails])];
  await db.collection('attendees').updateOne(
    { _id: keep._id },
    { $set: { name: canonicalName, emails: allEmails } }
  );

  // Re-point eventAttendees
  for (const e of events) {
    const eas: any[] = e.eventAttendees || [];
    let changed = false;
    const updated = eas.map((ea: any) => {
      if (ea.attendeeId.toString() === drop._id.toString()) {
        changed = true;
        return { ...ea, attendeeId: keep._id };
      }
      return ea;
    });
    const seen = new Set<string>();
    const deduped = updated.filter((ea: any) => {
      const key = ea.attendeeId.toString();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (changed) {
      await db.collection('events').updateOne({ _id: e._id }, { $set: { eventAttendees: deduped } });
      e.eventAttendees = deduped;
      console.log(`  ✓ Re-pointed "${e.name}"`);
    }
  }

  await db.collection('attendees').deleteOne({ _id: drop._id });
  console.log(`  ✓ Merged → "${canonicalName}" (deleted ${drop._id})`);
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI as string, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  const events = await db.collection('events').find({ _id: { $in: plan.eventIds } }).toArray() as any[];

  console.log('Merging Fernando Veliz...');
  await mergeByEmails(db, events, 'fveliz@payway.com.ar', 'feveliz@payway.com.ar', 'Fernando Véliz');

  console.log('\nMerging Flor de Maria Culqui...');
  await mergeByEmails(db, events, 'fculqui@payway.com.ar', 'fculqui@payway.com', 'Flor de Maria Culqui Huamán');

  console.log('\nRecalculating plan...');
  await recalculatePlanAttendees(PLAN_ID);
  const updated = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  console.log(`✓ Plan now has ${(updated.planAttendees || []).length} attendees`);

  await client.close();
  console.log('✓ Done');
}

main().catch(e => { console.error(e); process.exit(1); });
