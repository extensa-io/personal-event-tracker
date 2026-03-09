import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI not defined'); process.exit(1); }

async function main() {
  const planId = process.argv[2];
  if (!planId) { console.error('Usage: npx tsx src/scripts/planStats.ts <planId>'); process.exit(1); }

  const client = new MongoClient(uri!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(planId) });
  if (!plan) { console.error('Plan not found'); process.exit(1); }

  const events = await db.collection('events')
    .find({ _id: { $in: plan.eventIds || [] } })
    .sort({ 'period.date': 1 })
    .toArray() as any[];

  const planAttendees = (plan.planAttendees || []) as any[];

  // ── Basic counts ──────────────────────────────────────────────────────────
  const totalAttendees = planAttendees.length;
  const hybridAttendees = planAttendees.filter((a: any) => a.hybrid).length;
  const badgedAttendees = planAttendees.filter((a: any) => a.badges.length > 0).length;
  const totalBadgesEarned = planAttendees.reduce((sum: number, a: any) => sum + a.badges.length, 0);

  // Unique badge types across all attendees
  const allBadgeTypes = new Set<string>();
  for (const a of planAttendees) for (const b of a.badges) allBadgeTypes.add(b);

  // Attendees per event
  const virtualEvents = events.filter((e: any) => e.location?.virtual);
  const inPersonEvents = events.filter((e: any) => !e.location?.virtual);

  // Multi-event attendees
  const multiEventAttendees = planAttendees.filter((a: any) => a.eventIds.length > 1).length;

  // Scores
  const scores = planAttendees.map((a: any) => a.score);
  const maxScore = Math.max(...scores);
  const avgScore = scores.length ? (scores.reduce((s: number, v: number) => s + v, 0) / scores.length).toFixed(1) : 0;
  const topScorers = planAttendees.filter((a: any) => a.score === maxScore);

  // Badge conversion rate
  const badgeConversionRate = totalAttendees > 0
    ? ((badgedAttendees / totalAttendees) * 100).toFixed(1)
    : '0';

  // NPS / CSAT — in-person only
  const npsValues = inPersonEvents.filter((e: any) => e.report?.nps != null).map((e: any) => e.report.nps);
  const csatValues = inPersonEvents.filter((e: any) => e.report?.csat != null).map((e: any) => e.report.csat);
  const avgNps = npsValues.length ? (npsValues.reduce((s: number, v: number) => s + v, 0) / npsValues.length).toFixed(0) : null;
  const avgCsat = csatValues.length ? (csatValues.reduce((s: number, v: number) => s + v, 0) / csatValues.length).toFixed(0) : null;

  // Events with eventAttendees records but possibly missing from attendees collection
  const eventsWithNoAttendeeList = events.filter((e: any) => (e.eventAttendees?.length ?? 0) === 0);
  const missingAttendeeCount = eventsWithNoAttendeeList.reduce((sum: number, e: any) =>
    sum + (e.report?.attendees?.total ?? 0), 0);

  // ── Output ────────────────────────────────────────────────────────────────
  console.log(`\n========================================`);
  console.log(`  ENABLEMENT PLAN: ${plan.name}`);
  console.log(`========================================\n`);

  console.log(`EVENTS (${events.length} total)`);
  console.log(`  In-person : ${inPersonEvents.length}`);
  console.log(`  Virtual   : ${virtualEvents.length}`);
  if (events.length > 0) {
    console.log(`  Span      : ${events[0].period.date} → ${events[events.length - 1].period.date}`);
    console.log(`  Events    :`);
    for (const e of events) {
      const loc = e.location?.virtual ? 'Virtual' : `${e.location?.city}, ${e.location?.country}`;
      const att = (e.eventAttendees || []).length;
      console.log(`    • ${e.name} (${e.period.date}, ${loc}) — ${att} attendees`);
    }
  }

  console.log(`\nATTENDANCE`);
  if (eventsWithNoAttendeeList.length > 0) {
    console.log(`  ⚠️  INCOMPLETE — missing attendee list for:`);
    for (const e of eventsWithNoAttendeeList) console.log(`     • ${e.name} (${e.period?.date})`);
  }
  const knownLabel = eventsWithNoAttendeeList.length > 0 ? `${totalAttendees}+ (incomplete)` : `${totalAttendees}`;
  console.log(`  Total unique people     : ${knownLabel}`);
  console.log(`  Attended multiple events: ${multiEventAttendees} (of known attendees)`);
  console.log(`  Hybrid (in-person+virt) : ${hybridAttendees} (of known attendees)`);

  console.log(`\nBADGES & SKILLS`);
  console.log(`  Attendees who earned ≥1 badge : ${badgedAttendees} / ${totalAttendees} (${badgeConversionRate}%)`);
  console.log(`  Total badges earned           : ${totalBadgesEarned}`);
  console.log(`  Unique badge types            : ${allBadgeTypes.size}`);
  if (allBadgeTypes.size > 0) {
    for (const b of allBadgeTypes) console.log(`    · ${b}`);
  }

  console.log(`\nENGAGEMENT SCORES`);
  console.log(`  Average score : ${avgScore}`);
  console.log(`  Peak score    : ${maxScore} (${topScorers.length} attendee${topScorers.length !== 1 ? 's' : ''})`);
  if (topScorers.length <= 5) {
    for (const a of topScorers) console.log(`    → ${a.name} — ${a.badges.length} badge${a.badges.length !== 1 ? 's' : ''}, ${a.eventIds.length} event${a.eventIds.length !== 1 ? 's' : ''}`);
  }

  if (avgNps || avgCsat) {
    console.log(`\nSATISFACTION`);
    if (avgNps) console.log(`  Average NPS  : ${avgNps}`);
    if (avgCsat) console.log(`  Average CSAT : ${avgCsat}%`);
  }

  console.log('');
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
