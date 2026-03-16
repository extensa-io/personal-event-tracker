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

  // Collect all unique emails from badgedUsers across all events
  const badgedEmails = new Set<string>();
  let totalBadgedEntries = 0;
  for (const e of events) {
    for (const bu of (e.badgedUsers || [])) {
      badgedEmails.add(bu.email.toLowerCase());
      totalBadgedEntries++;
    }
  }

  // Check which emails exist in attendees collection
  const allBadgedEmailsArr = [...badgedEmails];
  const attendeeDocs = await db.collection('attendees').find({ emails: { $in: allBadgedEmailsArr } }).toArray() as any[];
  const matchedEmails = new Set<string>();
  for (const a of attendeeDocs) {
    for (const em of (a.emails || [])) matchedEmails.add(em.toLowerCase());
  }

  const unmatchedEmails = allBadgedEmailsArr.filter(em => matchedEmails.has(em) === false);
  console.log(`Total badgedUsers entries across events: ${totalBadgedEntries}`);
  console.log(`Unique badged emails: ${allBadgedEmailsArr.length}`);
  console.log(`Matched to attendees collection: ${matchedEmails.size}`);
  console.log(`Unmatched: ${unmatchedEmails.length}`);

  // Count badges for unmatched
  let unmatchedBadges = 0;
  console.log('\nUnmatched badged users (not found in attendees collection):');
  for (const e of events) {
    for (const bu of (e.badgedUsers || [])) {
      const isMatched = matchedEmails.has(bu.email.toLowerCase());
      if (isMatched === false) {
        unmatchedBadges += bu.badges.length;
        console.log(`  [${e.name}] ${bu.email} → badges: ${bu.badges.join(', ')}`);
      }
    }
  }
  console.log(`\nTotal badges from unmatched users: ${unmatchedBadges}`);
  console.log(`planAttendees badges sum: ${(plan.planAttendees || []).reduce((s: number, a: any) => s + a.badges.length, 0)}`);
  console.log(`report sum: ${events.reduce((s, e) => s + (e.report?.attendees?.badges ?? 0), 0)}`);
  console.log(`Expected: planAttendees sum + unmatched = ${(plan.planAttendees || []).reduce((s: number, a: any) => s + a.badges.length, 0) + unmatchedBadges}`);

  await client.close();
}

main().catch(e => { console.error(e); process.exit(1); });
