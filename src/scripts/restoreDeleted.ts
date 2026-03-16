/**
 * Restores Nahir Noelia Murana and gabriel dolo which were accidentally
 * deleted when the cleanup script ran twice on already-merged records.
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculatePlansForEvent } from '@/lib/plans';

config({ path: '.env.local' });

const PLAN_ID = '69aa08863892a5e3ecf20795';

// Known from data quality analysis
const RESTORE = [
  {
    name: 'Nahir Noelia Murana',
    emails: ['l1007921@bancogalicia.com.ar', 'nahir.murana@galicia.com.ar'],
    company: '',
    jobTitle: '',
  },
  {
    name: 'gabriel dolo',
    emails: ['gabriel.dolo@bancogalicia.com.ar', 'ggabriel.dolo@bancogalicia.com.ar'],
    company: '',
    jobTitle: '',
  },
];

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  const planEventIds: ObjectId[] = plan.eventIds || [];

  // Find events that still have orphaned attendeeId refs (pointing to deleted docs)
  // by loading all eventAttendees and cross-checking against the attendees collection
  const events = await db.collection('events').find({ _id: { $in: planEventIds } }).toArray() as any[];

  const allReferencedIds = new Set<string>();
  for (const e of events) {
    for (const ea of (e.eventAttendees || [])) {
      allReferencedIds.add(ea.attendeeId.toString());
    }
  }

  const existingDocs = await db.collection('attendees')
    .find({ _id: { $in: [...allReferencedIds].map(id => new ObjectId(id)) } })
    .toArray() as any[];
  const existingIds = new Set(existingDocs.map(d => d._id.toString()));

  const orphanedIds = [...allReferencedIds].filter(id => !existingIds.has(id));
  console.log(`\nOrphaned attendeeIds in events: ${orphanedIds.length}`);
  for (const id of orphanedIds) {
    // Find which event(s) reference this id
    for (const e of events) {
      const ea = (e.eventAttendees || []).find((a: any) => a.attendeeId.toString() === id);
      if (ea) console.log(`  ${id} → "${e.name}" (engagement: ${ea.engagement})`);
    }
  }

  if (orphanedIds.length !== 2) {
    console.log('\n⚠ Expected exactly 2 orphaned IDs (Nahir + Gabriel). Aborting.');
    await client.close();
    return;
  }

  // Re-insert the two records and map orphaned IDs to new IDs
  // We'll assign each orphan to the correct person based on which events they attended
  // From the cleanup log: both were in Data Modeling + CRUD
  // Nahir: l1007921 (Data Modeling) + nahir.murana (unknown which event — assign arbitrarily)
  // We insert both records and replace orphaned refs in events

  // Insert records
  const newIds: ObjectId[] = [];
  for (const r of RESTORE) {
    // Safety check — don't insert if already exists
    const existing = await db.collection('attendees').findOne({ emails: r.emails[0] });
    if (existing) {
      console.log(`\n  Already exists: ${r.name} — skipping insert`);
      newIds.push(existing._id);
      continue;
    }
    const result = await db.collection('attendees').insertOne({
      name: r.name,
      emails: r.emails,
      company: r.company,
      jobTitle: r.jobTitle,
    });
    newIds.push(result.insertedId);
    console.log(`\n  ✓ Re-inserted: "${r.name}" → ${result.insertedId}`);
  }

  // Assign orphaned IDs to new IDs (one each)
  // Since both attended the same two events, we split: assign orphan[0] → newIds[0], orphan[1] → newIds[1]
  // Then each new record ends up in both events after re-pointing
  const assignments = new Map([
    [orphanedIds[0], newIds[0]],
    [orphanedIds[1], newIds[1]],
  ]);

  // Re-point eventAttendees
  for (const event of events) {
    let changed = false;
    const updated = (event.eventAttendees || []).map((ea: any) => {
      const newId = assignments.get(ea.attendeeId.toString());
      if (newId) { changed = true; return { ...ea, attendeeId: newId }; }
      return ea;
    });
    if (changed) {
      await db.collection('events').updateOne({ _id: event._id }, { $set: { eventAttendees: updated } });
      console.log(`  ✓ Re-pointed eventAttendees in "${event.name}"`);
    }
  }

  // Recalculate plan
  console.log('\n  Recalculating plan...');
  for (const eventId of planEventIds) {
    await recalculatePlansForEvent(eventId.toString());
  }

  const updated = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  console.log(`  ✓ Plan attendees after restore: ${(updated.planAttendees || []).length}`);

  await client.close();
  console.log('\n✓ Done');
}

main().catch(err => { console.error(err); process.exit(1); });
