import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

const PLAN_ID = '69aa08863892a5e3ecf20795';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  const planAttendees: any[] = plan.planAttendees || [];

  // Helper: look up attendee doc by attendeeId
  const allIds = planAttendees.map(a => new ObjectId(a.attendeeId));
  const docs = await db.collection('attendees').find({ _id: { $in: allIds } }).toArray() as any[];
  const docById = new Map(docs.map(d => [d._id.toString(), d]));

  // ── 1. nah mur duplicates ──────────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════');
  console.log('1. "nah mur" / "nah Mur" duplicates');
  console.log('═══════════════════════════════════════════════');
  const nahMur = planAttendees.filter(a => /^nah\s+mur/i.test(a.name));
  for (const a of nahMur) {
    const doc = docById.get(a.attendeeId?.toString());
    console.log(`  planAttendee: "${a.name}" | email: ${a.email} | score: ${a.score} | badges: ${a.badges.length} | events: ${a.eventIds.length}`);
    console.log(`  attendeeDoc : name="${doc?.name}" | emails: [${doc?.emails?.join(', ')}] | company: ${doc?.company || '—'}`);
  }

  // ── 2. @mongodb.com users ─────────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════');
  console.log('2. @mongodb.com users in the plan');
  console.log('═══════════════════════════════════════════════');
  const mongodbUsers = planAttendees.filter(a => a.email?.toLowerCase().endsWith('@mongodb.com'));
  for (const a of mongodbUsers) {
    const doc = docById.get(a.attendeeId?.toString());
    console.log(`  "${a.name}" <${a.email}> | score: ${a.score} | badges: ${a.badges.length} | events: ${a.eventIds.length}`);
    // Which events?
    const eventDocs = await db.collection('events').find({ _id: { $in: a.eventIds.map((id: any) => new ObjectId(id)) } }).toArray() as any[];
    for (const e of eventDocs) console.log(`    → ${e.name} (${e.period?.date})`);
    // Are they in the attendees collection?
    console.log(`  attendeeDoc : name="${doc?.name}" | emails: [${doc?.emails?.join(', ')}]`);
  }
  if (mongodbUsers.length === 0) console.log('  None found.');

  // ── 3. gabriel dolo duplicates ────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════');
  console.log('3. "gabriel dolo" duplicates');
  console.log('═══════════════════════════════════════════════');
  const gabriel = planAttendees.filter(a => /gabriel.*dolo/i.test(a.name));
  for (const a of gabriel) {
    const doc = docById.get(a.attendeeId?.toString());
    console.log(`  planAttendee: "${a.name}" | email: ${a.email} | score: ${a.score} | badges: ${a.badges.length}`);
    console.log(`  attendeeDoc : name="${doc?.name}" | emails: [${doc?.emails?.join(', ')}] | company: ${doc?.company || '—'}`);
    const eventDocs = await db.collection('events').find({ _id: { $in: a.eventIds.map((id: any) => new ObjectId(id)) } }).toArray() as any[];
    for (const e of eventDocs) console.log(`    → ${e.name} (${e.period?.date})`);
  }

  // ── 4. Luis (Alexis) Sanchez ──────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════');
  console.log('4. Luis Sanchez / Luis Alexis Sanchez');
  console.log('═══════════════════════════════════════════════');
  const luis = planAttendees.filter(a => /luis.*sanchez/i.test(a.name));
  for (const a of luis) {
    const doc = docById.get(a.attendeeId?.toString());
    console.log(`  planAttendee: "${a.name}" | email: ${a.email} | score: ${a.score} | badges: ${a.badges.length}`);
    console.log(`  attendeeDoc : name="${doc?.name}" | emails: [${doc?.emails?.join(', ')}] | company: ${doc?.company || '—'}`);
    const eventDocs = await db.collection('events').find({ _id: { $in: a.eventIds.map((id: any) => new ObjectId(id)) } }).toArray() as any[];
    for (const e of eventDocs) console.log(`    → ${e.name} (${e.period?.date})`);
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════');
  console.log('SUMMARY');
  console.log('═══════════════════════════════════════════════');
  console.log(`  nah mur entries      : ${nahMur.length}`);
  console.log(`  @mongodb.com entries : ${mongodbUsers.length}`);
  console.log(`  gabriel dolo entries : ${gabriel.length}`);
  console.log(`  luis sanchez entries : ${luis.length}`);

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
