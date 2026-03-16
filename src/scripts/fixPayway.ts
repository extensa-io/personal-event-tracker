import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculatePlanAttendees } from '@/lib/plans';
config({ path: '.env.local' });

const PLAN_ID = '69a9fc79ec65fb15d2444595';

const DUPLICATES = [
  'Carlos Lozano',
  'Ezequiel Aparicio',
  'Fernando Veliz',
  'Flor de Maria Culqui',
  'Javier Ulrich',
  'Norman Ruiz',
  'VICTOR MARTINEZ',
];

function normalize(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim();
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI as string, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  const events = await db.collection('events').find({ _id: { $in: plan.eventIds } }).toArray() as any[];

  // ── Step 1: find all attendee docs matching each duplicate name ──────────────
  const merges: { keep: any; drop: any[] }[] = [];

  for (const targetName of DUPLICATES) {
    const norm = normalize(targetName);
    const matches = await db.collection('attendees').find({}).toArray() as any[];
    const group = matches.filter(a => normalize(a.name) === norm);

    if (group.length < 2) {
      console.log(`  [skip] "${targetName}" — found ${group.length} doc(s), nothing to merge`);
      continue;
    }

    // Keep the one with most emails / richest data
    group.sort((a, b) => (b.emails?.length ?? 0) - (a.emails?.length ?? 0));
    const keep = group[0];
    const drop = group.slice(1);
    console.log(`\n"${targetName}" — ${group.length} docs:`);
    for (const a of group) {
      console.log(`  ${a._id}  emails: ${(a.emails || []).join(', ')} ${a === keep ? '[KEEP]' : '[DROP]'}`);
    }
    merges.push({ keep, drop });
  }

  if (merges.length === 0) {
    console.log('\nNothing to merge.');
    await client.close();
    return;
  }

  // ── Step 2: merge ─────────────────────────────────────────────────────────────
  console.log('\n--- Merging ---');
  for (const { keep, drop } of merges) {
    const dropIds = drop.map(d => d._id);

    // Merge all emails into keep
    const allEmails = [...new Set([
      ...(keep.emails || []),
      ...drop.flatMap((d: any) => d.emails || []),
    ])];
    await db.collection('attendees').updateOne(
      { _id: keep._id },
      { $set: { emails: allEmails } }
    );

    // Re-point eventAttendees in all plan events
    for (const e of events) {
      const eas: any[] = e.eventAttendees || [];
      let changed = false;
      const updated = eas.map((ea: any) => {
        if (dropIds.some((id: ObjectId) => id.toString() === ea.attendeeId.toString())) {
          changed = true;
          return { ...ea, attendeeId: keep._id };
        }
        return ea;
      });
      // Deduplicate: if keep already existed in this event, remove extra entries
      const seen = new Set<string>();
      const deduped = updated.filter((ea: any) => {
        const key = ea.attendeeId.toString();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (changed) {
        await db.collection('events').updateOne({ _id: e._id }, { $set: { eventAttendees: deduped } });
        // refresh local copy for next iteration
        e.eventAttendees = deduped;
        console.log(`  ✓ Re-pointed "${e.name}"`);
      }
    }

    // Delete dropped docs
    await db.collection('attendees').deleteMany({ _id: { $in: dropIds } });
    console.log(`✓ Merged ${keep.name} (kept ${keep._id}, deleted ${dropIds.length})`);
  }

  // ── Step 3: rename Mariela Payway → Mariela Maciel ───────────────────────────
  console.log('\n--- Rename ---');
  const mariela = await db.collection('attendees').findOne({
    name: { $regex: /mariela/i, $options: 'i' },
    emails: { $elemMatch: { $regex: /payway/i, $options: 'i' } },
  }) as any;

  if (mariela) {
    await db.collection('attendees').updateOne({ _id: mariela._id }, { $set: { name: 'Mariela Maciel' } });
    console.log(`✓ Renamed "${mariela.name}" → "Mariela Maciel"`);
  } else {
    // Try by name alone
    const byName = await db.collection('attendees').findOne({ name: { $regex: /mariela payway/i } }) as any;
    if (byName) {
      await db.collection('attendees').updateOne({ _id: byName._id }, { $set: { name: 'Mariela Maciel' } });
      console.log(`✓ Renamed "${byName.name}" → "Mariela Maciel"`);
    } else {
      console.log('  Mariela Payway not found by email domain, searching plan attendees...');
      const inPlan = (plan.planAttendees || []).find((a: any) => /mariela/i.test(a.name));
      if (inPlan) {
        await db.collection('attendees').updateOne({ _id: inPlan.attendeeId }, { $set: { name: 'Mariela Maciel' } });
        console.log(`  ✓ Renamed via plan cache: "${inPlan.name}" → "Mariela Maciel"`);
      } else {
        console.log('  ⚠ Mariela not found');
      }
    }
  }

  // ── Step 4: recalculate plan ─────────────────────────────────────────────────
  console.log('\nRecalculating plan...');
  await recalculatePlanAttendees(PLAN_ID);
  const updated = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  console.log(`✓ Plan now has ${(updated.planAttendees || []).length} attendees`);

  await client.close();
  console.log('✓ Done');
}

main().catch(e => { console.error(e); process.exit(1); });
