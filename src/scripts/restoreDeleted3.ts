import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
config({ path: '.env.local' });

const PLAN_ID = '69aa08863892a5e3ecf20795';

const RECORDS = [
  {
    _id: new ObjectId('69aeeefbf3923a32b75a4a6f'),
    name: 'Nahir Noelia Murana',
    emails: ['l1007921@bancogalicia.com.ar', 'nahir.murana@galicia.com.ar'],
    company: '', jobTitle: '',
  },
  {
    _id: new ObjectId('69aeeefbf3923a32b75a4a70'),
    name: 'gabriel dolo',
    emails: ['gabriel.dolo@bancogalicia.com.ar', 'ggabriel.dolo@bancogalicia.com.ar'],
    company: '', jobTitle: '',
  },
];

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;

  // 1. Re-insert attendee documents with original IDs
  for (const r of RECORDS) {
    const existing = await db.collection('attendees').findOne({ _id: r._id });
    if (existing) { console.log(`Already exists: ${r.name}`); continue; }
    await db.collection('attendees').insertOne(r as any);
    console.log(`✓ Re-inserted: ${r.name} (${r._id})`);
  }

  // 2. Re-add to eventAttendees using eventIds from cached planAttendees
  for (const r of RECORDS) {
    const cached = plan.planAttendees.find((a: any) => a.attendeeId.toString() === r._id.toString());
    if (!cached) { console.log(`Not in plan cache: ${r.name}`); continue; }
    for (const eventId of cached.eventIds) {
      const ev = await db.collection('events').findOne({ _id: new ObjectId(eventId.toString()) }) as any;
      if (!ev) continue;
      const already = (ev.eventAttendees || []).some((ea: any) => ea.attendeeId.toString() === r._id.toString());
      if (already) { console.log(`Already in "${ev.name}": ${r.name}`); continue; }
      await db.collection('events').updateOne(
        { _id: ev._id },
        { $push: { eventAttendees: { attendeeId: r._id, engagement: 'meaningful' } } } as any
      );
      console.log(`✓ Added ${r.name} to "${ev.name}"`);
    }
  }

  // 3. Recalculate planAttendees inline
  console.log('\nRecalculating plan...');
  const events = await db.collection('events').find({ _id: { $in: plan.eventIds } }).toArray() as any[];
  const eventIsVirtual = new Map(events.map((e: any) => [e._id.toString(), e.location?.virtual ?? false]));

  const allIds = new Set<string>();
  for (const e of events) for (const ea of (e.eventAttendees || [])) allIds.add(ea.attendeeId.toString());

  const allDocs = await db.collection('attendees')
    .find({ _id: { $in: [...allIds].map(id => new ObjectId(id)) } })
    .toArray() as any[];
  const docById = new Map(allDocs.map((d: any) => [d._id.toString(), d]));
  const emailToId = new Map<string, string>();
  for (const d of allDocs) for (const em of (d.emails || [])) emailToId.set(em.toLowerCase(), d._id.toString());

  const attEvents = new Map<string, Set<string>>();
  const attBadges = new Map<string, Set<string>>();
  for (const e of events) {
    for (const ea of (e.eventAttendees || [])) {
      const aid = ea.attendeeId.toString();
      if (!attEvents.has(aid)) attEvents.set(aid, new Set());
      attEvents.get(aid)!.add(e._id.toString());
    }
    for (const bu of (e.badgedUsers || [])) {
      const aid = emailToId.get(bu.email.toLowerCase());
      if (!aid) continue;
      if (!attBadges.has(aid)) attBadges.set(aid, new Set());
      for (const b of bu.badges) attBadges.get(aid)!.add(b);
    }
  }

  const planAttendees: any[] = [];
  for (const [aid, evtIds] of attEvents) {
    const doc = docById.get(aid);
    if (!doc) continue;
    const badges = [...(attBadges.get(aid) || [])];
    const ec = evtIds.size;
    const bc = badges.length;
    const score = (ec > 0 ? 1 + ec : 0) + (bc > 0 ? 2 + bc : 0);
    const hasVirt = [...evtIds].some(id => eventIsVirtual.get(id) === true);
    const hasIn   = [...evtIds].some(id => eventIsVirtual.get(id) === false);
    planAttendees.push({
      attendeeId: new ObjectId(aid),
      name: doc.name, email: doc.emails[0] || '',
      eventIds: [...evtIds].map(id => new ObjectId(id)),
      badges, score, hybrid: hasVirt && hasIn,
    });
  }
  planAttendees.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  await db.collection('enablementPlans').updateOne(
    { _id: new ObjectId(PLAN_ID) },
    { $set: { planAttendees } }
  );

  const nahir   = planAttendees.find(a => a.name === 'Nahir Noelia Murana');
  const gabriel = planAttendees.find(a => a.name === 'gabriel dolo');
  console.log(`✓ Plan recalculated: ${planAttendees.length} attendees`);
  console.log(`  Nahir  : ${nahir  ? `score=${nahir.score}, events=${nahir.eventIds.length}`  : 'MISSING'}`);
  console.log(`  Gabriel: ${gabriel ? `score=${gabriel.score}, events=${gabriel.eventIds.length}` : 'MISSING'}`);

  await client.close();
  console.log('✓ Done');
}

main().catch(err => { console.error(err); process.exit(1); });
