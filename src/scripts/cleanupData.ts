/**
 * Data cleanup script:
 *  1. Merge "nah mur" duplicates → Nahir Noelia Murana
 *  2. Remove @mongodb.com users from events and attendees collection
 *  3. Merge gabriel dolo typo email into correct email
 *  Then recalculates the plan.
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { recalculatePlansForEvent } from '@/lib/plans';

config({ path: '.env.local' });

const PLAN_ID = '69aa08863892a5e3ecf20795';

async function mergeAttendees(
  db: any,
  keepEmail: string,
  dropEmail: string,
  canonicalName: string,
  label: string
) {
  console.log(`\n── ${label}`);
  const keep = await db.collection('attendees').findOne({ emails: keepEmail }) as any;
  const drop = await db.collection('attendees').findOne({ emails: dropEmail }) as any;

  if (!keep) { console.log(`  ✗ Keep record not found: ${keepEmail}`); return; }
  if (!drop) { console.log(`  ✗ Drop record not found: ${dropEmail}`); return; }

  console.log(`  Keep : "${keep.name}" (${keep._id}) — [${keep.emails.join(', ')}]`);
  console.log(`  Drop : "${drop.name}" (${drop._id}) — [${drop.emails.join(', ')}]`);

  // 1. Merge emails into keep record and set canonical name
  const mergedEmails = [...new Set([...keep.emails, ...drop.emails])];
  await db.collection('attendees').updateOne(
    { _id: keep._id },
    { $set: { name: canonicalName, emails: mergedEmails } }
  );
  console.log(`  ✓ Updated keep record: name="${canonicalName}", emails=[${mergedEmails.join(', ')}]`);

  // 2. Re-point any eventAttendees referencing the drop record to the keep record
  const events = await db.collection('events')
    .find({ 'eventAttendees.attendeeId': drop._id })
    .toArray() as any[];

  for (const event of events) {
    const updated = event.eventAttendees.map((ea: any) =>
      ea.attendeeId.toString() === drop._id.toString()
        ? { ...ea, attendeeId: keep._id }
        : ea
    );
    await db.collection('events').updateOne({ _id: event._id }, { $set: { eventAttendees: updated } });
    console.log(`  ✓ Re-pointed eventAttendees in "${event.name}"`);
  }

  // 3. Delete drop record
  await db.collection('attendees').deleteOne({ _id: drop._id });
  console.log(`  ✓ Deleted drop record (${drop._id})`);
}

async function removeAttendee(db: any, email: string) {
  const doc = await db.collection('attendees').findOne({ emails: email }) as any;
  if (!doc) { console.log(`  ✗ Not found: ${email}`); return; }

  // Remove from all eventAttendees
  const events = await db.collection('events')
    .find({ 'eventAttendees.attendeeId': doc._id })
    .toArray() as any[];

  for (const event of events) {
    const filtered = event.eventAttendees.filter(
      (ea: any) => ea.attendeeId.toString() !== doc._id.toString()
    );
    await db.collection('events').updateOne({ _id: event._id }, { $set: { eventAttendees: filtered } });
    console.log(`    ✓ Removed from "${event.name}"`);
  }

  await db.collection('attendees').deleteOne({ _id: doc._id });
  console.log(`    ✓ Deleted attendee record: "${doc.name}" <${email}>`);
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  // ── Fix 1: merge nah mur ──────────────────────────────────────────────────
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('  FIX 1: Merge nah mur duplicates');
  console.log('╚══════════════════════════════════════════════╝');
  await mergeAttendees(
    db,
    'l1007921@bancogalicia.com.ar',   // keep (corporate)
    'nahir.murana@galicia.com.ar',    // drop
    'Nahir Noelia Murana',
    'nah mur → Nahir Noelia Murana'
  );

  // ── Fix 2: remove @mongodb.com users ─────────────────────────────────────
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('  FIX 2: Remove @mongodb.com users');
  console.log('╚══════════════════════════════════════════════╝');
  const mongodbEmails = [
    'abimael.santiago@mongodb.com',
    'webinars@mongodb.com',
    'nestor.daza@mongodb.com',
    'david.radzinsky@mongodb.com',
    'diego.glez@mongodb.com',
  ];
  for (const email of mongodbEmails) {
    console.log(`\n  Removing: ${email}`);
    await removeAttendee(db, email);
  }

  // ── Fix 3: merge gabriel dolo typo email ─────────────────────────────────
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('  FIX 3: Merge gabriel dolo typo email');
  console.log('╚══════════════════════════════════════════════╝');
  await mergeAttendees(
    db,
    'gabriel.dolo@bancogalicia.com.ar',   // keep (correct)
    'ggabriel.dolo@bancogalicia.com.ar',  // drop (typo)
    'gabriel dolo',
    'ggabriel.dolo → gabriel.dolo'
  );

  // ── Recalculate plan ──────────────────────────────────────────────────────
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('  Recalculating plan...');
  console.log('╚══════════════════════════════════════════════╝');

  // Get all event IDs in the plan to recalculate each
  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  for (const eventId of (plan.eventIds || [])) {
    await recalculatePlansForEvent(eventId.toString());
  }
  console.log('  ✓ Plan recalculated');

  // Final counts
  const updatedPlan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  console.log(`\n  Plan attendees after cleanup: ${(updatedPlan.planAttendees || []).length}`);

  await client.close();
  console.log('\n✓ Done\n');
}

main().catch(err => { console.error(err); process.exit(1); });
