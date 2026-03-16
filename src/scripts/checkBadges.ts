import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
config({ path: '.env.local' });

const PLAN_ID = '69aa08863892a5e3ecf20795';

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI as string, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  const events = await db.collection('events').find({ _id: { $in: plan.eventIds } }).toArray() as any[];

  // Event report badge totals
  console.log('Event report.attendees.badges:');
  let reportSum = 0;
  for (const e of events) {
    const badges = e.report?.attendees?.badges ?? 0;
    reportSum += badges;
    console.log(`  ${e.name}: ${badges}`);
  }
  console.log(`  TOTAL: ${reportSum}`);

  // planAttendees badges sum
  const planBadgesSum = (plan.planAttendees || []).reduce((s: number, a: any) => s + a.badges.length, 0);
  console.log(`\nplanAttendees badges sum: ${planBadgesSum}`);
  console.log(`planAttendees count: ${(plan.planAttendees || []).length}`);

  // Badge names appearing in multiple events (same badge name, different events)
  const badgeToEvents = new Map<string, string[]>();
  for (const e of events) {
    for (const bu of (e.badgedUsers || [])) {
      for (const badge of bu.badges) {
        if (!badgeToEvents.has(badge)) badgeToEvents.set(badge, []);
        badgeToEvents.get(badge)!.push(e.name);
      }
    }
  }

  const sharedBadges = [...badgeToEvents.entries()].filter(([, evts]) => new Set(evts).size > 1);
  console.log(`\nBadge names appearing in multiple distinct events: ${sharedBadges.length}`);
  for (const [badge, evts] of sharedBadges.slice(0, 10)) {
    console.log(`  '${badge}' in: ${[...new Set(evts)].join(' | ')}`);
  }

  // People who earned same badge in multiple events
  const personBadgeEvents = new Map<string, Map<string, string[]>>();
  for (const e of events) {
    for (const bu of (e.badgedUsers || [])) {
      const key = bu.email.toLowerCase();
      if (!personBadgeEvents.has(key)) personBadgeEvents.set(key, new Map());
      for (const badge of bu.badges) {
        if (!personBadgeEvents.get(key)!.has(badge)) personBadgeEvents.get(key)!.set(badge, []);
        personBadgeEvents.get(key)!.get(badge)!.push(e.name);
      }
    }
  }

  console.log('\nPeople who earned the same badge in multiple events:');
  let dupCount = 0;
  for (const [email, badgeMap] of personBadgeEvents) {
    for (const [badge, evts] of badgeMap) {
      if (evts.length > 1) {
        console.log(`  ${email}: '${badge}' in: ${evts.join(', ')}`);
        dupCount++;
      }
    }
  }
  if (dupCount === 0) console.log('  None.');

  await client.close();
}

main().catch(e => { console.error(e); process.exit(1); });
