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

  // ── Check for remaining duplicates not caught (Fernando Veliz, Flor de Maria Culqui) ──
  const checkNames = ['Fernando Veliz', 'Flor de Maria Culqui'];
  for (const name of checkNames) {
    const inPlan = (plan.planAttendees || []).filter((a: any) =>
      a.name.toLowerCase().includes(name.split(' ')[0].toLowerCase())
    );
    console.log(`Plan entries matching "${name.split(' ')[0]}": ${inPlan.map((a: any) => `"${a.name}" <${a.email}>`).join(', ') || 'none'}`);
  }

  // ── Rename Mariela ────────────────────────────────────────────────────────────
  const allAttendees = await db.collection('attendees').find({
    name: /mariela/i,
  }).toArray() as any[];

  console.log(`\nMariela entries: ${allAttendees.length}`);
  for (const a of allAttendees) {
    console.log(`  ${a._id} "${a.name}" emails: ${a.emails.join(', ')}`);
  }

  // Find the payway one — check by email domain or name containing "payway"
  const mariela = allAttendees.find(a =>
    /payway/i.test(a.name) ||
    a.emails.some((e: string) => /payway/i.test(e))
  ) || allAttendees.find(a =>
    (plan.planAttendees || []).some((pa: any) =>
      pa.attendeeId?.toString() === a._id.toString() && /mariela/i.test(pa.name)
    )
  );

  if (mariela) {
    await db.collection('attendees').updateOne({ _id: mariela._id }, { $set: { name: 'Mariela Maciel' } });
    console.log(`✓ Renamed "${mariela.name}" → "Mariela Maciel"`);
  } else {
    console.log('⚠ Could not identify which Mariela to rename — showing all plan Mariellas:');
    const planMarielas = (plan.planAttendees || []).filter((a: any) => /mariela/i.test(a.name));
    for (const a of planMarielas) {
      console.log(`  attendeeId=${a.attendeeId} name="${a.name}" email="${a.email}"`);
    }
  }

  // ── Recalculate plan ──────────────────────────────────────────────────────────
  console.log('\nRecalculating plan...');
  await recalculatePlanAttendees(PLAN_ID);
  const updated = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  console.log(`✓ Plan now has ${(updated.planAttendees || []).length} attendees`);

  await client.close();
  console.log('✓ Done');
}

main().catch(e => { console.error(e); process.exit(1); });
