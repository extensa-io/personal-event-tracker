import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

const PLAN_ID = '69aa08863892a5e3ecf20795';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  const planEventIds: ObjectId[] = plan.eventIds || [];
  const events = await db.collection('events').find({ _id: { $in: planEventIds } }).toArray() as any[];

  // Find orphaned attendeeIds
  const allRefIds = new Set<string>();
  for (const e of events) for (const ea of (e.eventAttendees || [])) allRefIds.add(ea.attendeeId.toString());

  const existingDocs = await db.collection('attendees')
    .find({ _id: { $in: [...allRefIds].map(id => new ObjectId(id)) } })
    .toArray() as any[];
  const existingIds = new Set(existingDocs.map(d => d._id.toString()));
  const orphaned = [...allRefIds].filter(id => !existingIds.has(id));

  console.log(`Orphaned refs: ${orphaned.length}`);
  for (const id of orphaned) {
    for (const e of events) {
      const ea = (e.eventAttendees || []).find((a: any) => a.attendeeId.toString() === id);
      if (ea) console.log(`  ${id} in "${e.name}" (${ea.engagement})`);
    }
  }

  if (orphaned.length !== 2) {
    console.log('Expected 2 orphans. Aborting.');
    await client.close(); return;
  }

  // Re-insert the two records
  const RESTORE = [
    { name: 'Nahir Noelia Murana', emails: ['l1007921@bancogalicia.com.ar', 'nahir.murana@galicia.com.ar'] },
    { name: 'gabriel dolo',        emails: ['gabriel.dolo@bancogalicia.com.ar', 'ggabriel.dolo@bancogalicia.com.ar'] },
  ];

  const newIds: ObjectId[] = [];
  for (const r of RESTORE) {
    const existing = await db.collection('attendees').findOne({ emails: r.emails[0] }) as any;
    if (existing) { console.log(`Already exists: ${r.name}`); newIds.push(existing._id); continue; }
    const result = await db.collection('attendees').insertOne({ name: r.name, emails: r.emails, company: '', jobTitle: '' });
    newIds.push(result.insertedId);
    console.log(`✓ Re-inserted "${r.name}" → ${result.insertedId}`);
  }

  // Map orphan[i] → newId[i] and re-point events
  const map = new Map([[orphaned[0], newIds[0]], [orphaned[1], newIds[1]]]);
  for (const event of events) {
    let changed = false;
    const updated = (event.eventAttendees || []).map((ea: any) => {
      const newId = map.get(ea.attendeeId.toString());
      if (newId) { changed = true; return { ...ea, attendeeId: newId }; }
      return ea;
    });
    if (changed) {
      await db.collection('events').updateOne({ _id: event._id }, { $set: { eventAttendees: updated } });
      console.log(`✓ Re-pointed "${event.name}"`);
    }
  }

  // Recalculate planAttendees inline (avoid importing lib/plans which causes hanging)
  console.log('\nRecalculating plan attendees...');
  const updatedEvents = await db.collection('events').find({ _id: { $in: planEventIds } }).toArray() as any[];
  const eventIsVirtual = new Map(updatedEvents.map((e: any) => [e._id.toString(), e.location?.virtual]));

  const allIds2 = new Set<string>();
  for (const e of updatedEvents) for (const ea of (e.eventAttendees || [])) allIds2.add(ea.attendeeId.toString());
  const allDocs = await db.collection('attendees').find({ _id: { $in: [...allIds2].map(id => new ObjectId(id)) } }).toArray() as any[];
  const docById = new Map(allDocs.map(d => [d._id.toString(), d]));
  const emailToId = new Map<string, string>();
  for (const d of allDocs) for (const em of (d.emails || [])) emailToId.set(em.toLowerCase(), d._id.toString());

  const attendeeEvents = new Map<string, Set<string>>();
  const attendeeBadges = new Map<string, Set<string>>();
  for (const e of updatedEvents) {
    const eid = e._id.toString();
    for (const ea of (e.eventAttendees || [])) {
      const aid = ea.attendeeId.toString();
      if (!attendeeEvents.has(aid)) attendeeEvents.set(aid, new Set());
      attendeeEvents.get(aid)!.add(eid);
    }
    for (const bu of (e.badgedUsers || [])) {
      const aid = emailToId.get(bu.email.toLowerCase());
      if (!aid) continue;
      if (!attendeeBadges.has(aid)) attendeeBadges.set(aid, new Set());
      for (const b of bu.badges) attendeeBadges.get(aid)!.add(b);
    }
  }

  const planAttendees = [];
  for (const [aid, evtIds] of attendeeEvents) {
    const doc = docById.get(aid); if (!doc) continue;
    const badges = [...(attendeeBadges.get(aid) || [])];
    const ec = evtIds.size; const bc = badges.length;
    const score = (ec > 0 ? 1 + ec : 0) + (bc > 0 ? 2 + bc : 0);
    const hasVirt = [...evtIds].some(id => eventIsVirtual.get(id) === true);
    const hasIn   = [...evtIds].some(id => eventIsVirtual.get(id) === false);
    planAttendees.push({
      attendeeId: new ObjectId(aid), name: doc.name, email: doc.emails[0] || '',
      eventIds: [...evtIds].map(id => new ObjectId(id)), badges, score, hybrid: hasVirt && hasIn,
    });
  }
  planAttendees.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  await db.collection('enablementPlans').updateOne({ _id: new ObjectId(PLAN_ID) }, { $set: { planAttendees } });
  console.log(`✓ Plan recalculated — ${planAttendees.length} attendees`);

  await client.close();
  console.log('✓ Done');
}

main().catch(err => { console.error(err); process.exit(1); });
