import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not defined');
  process.exit(1);
}

async function main() {
  const client = new MongoClient(uri!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plans = await db.collection('enablementPlans').find().toArray();
  console.log(`Found ${plans.length} plan(s)`);

  for (const plan of plans) {
    console.log(`\nProcessing: "${plan.name}"`);

    const events = await db.collection('events')
      .find({ _id: { $in: plan.eventIds } })
      .toArray();

    const eventIsVirtual = new Map(events.map((e: any) => [e._id.toString(), e.location?.virtual]));

    const allAttendeeIdStrs = new Set<string>();
    for (const event of events) {
      for (const ea of (event.eventAttendees || [])) {
        allAttendeeIdStrs.add(ea.attendeeId.toString());
      }
    }

    const allAttendeeIds = [...allAttendeeIdStrs].map(id => new ObjectId(id));
    const attendeeDocs = allAttendeeIds.length > 0
      ? await db.collection('attendees').find({ _id: { $in: allAttendeeIds } }).toArray()
      : [];

    const attendeeById = new Map(attendeeDocs.map((a: any) => [a._id.toString(), a]));

    const attendeeIdByEmail = new Map<string, string>();
    for (const a of attendeeDocs as any[]) {
      for (const email of (a.emails || [])) {
        attendeeIdByEmail.set(email.toLowerCase(), a._id.toString());
      }
    }

    const attendeeEventIds = new Map<string, Set<string>>();
    const attendeeBadges = new Map<string, Set<string>>();

    for (const event of events as any[]) {
      const eventId = event._id.toString();
      for (const ea of (event.eventAttendees || [])) {
        const aid = ea.attendeeId.toString();
        if (!attendeeEventIds.has(aid)) attendeeEventIds.set(aid, new Set());
        attendeeEventIds.get(aid)!.add(eventId);
      }
      for (const bu of (event.badgedUsers || [])) {
        const aid = attendeeIdByEmail.get(bu.email?.toLowerCase());
        if (!aid) continue;
        if (!attendeeBadges.has(aid)) attendeeBadges.set(aid, new Set());
        for (const badge of (bu.badges || [])) {
          attendeeBadges.get(aid)!.add(badge);
        }
      }
    }

    const planAttendees = [];
    for (const [aid, eventIdSet] of attendeeEventIds) {
      const attendee = attendeeById.get(aid) as any;
      if (!attendee) continue;

      const badges = [...(attendeeBadges.get(aid) || [])];
      const eventCount = eventIdSet.size;
      const badgeCount = badges.length;
      const score = (eventCount > 0 ? 1 + eventCount : 0) + (badgeCount > 0 ? 2 + badgeCount : 0);
      const hasVirtual = [...eventIdSet].some(eid => eventIsVirtual.get(eid) === true);
      const hasInPerson = [...eventIdSet].some(eid => eventIsVirtual.get(eid) === false);

      planAttendees.push({
        attendeeId: new ObjectId(aid),
        name: attendee.name,
        email: attendee.emails?.[0] || '',
        eventIds: [...eventIdSet].map(id => new ObjectId(id)),
        badges,
        score,
        hybrid: hasVirtual && hasInPerson,
      });
    }

    planAttendees.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

    await db.collection('enablementPlans').updateOne(
      { _id: plan._id },
      { $set: { planAttendees } }
    );

    const hybrid = planAttendees.filter(a => a.hybrid).length;
    console.log(`  → ${planAttendees.length} attendees, ${hybrid} hybrid, scores ${planAttendees[0]?.score ?? 0}–${planAttendees[planAttendees.length - 1]?.score ?? 0}`);
  }

  console.log('\nDone.');
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
