/**
 * Measures the impact of a single event within its enablement plan.
 * Usage: npx tsx src/scripts/eventImpact.ts <eventId> <planId>
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';

config({ path: '.env.local' });

async function main() {
  const [eventId, planId] = process.argv.slice(2);
  if (!eventId || !planId) {
    console.error('Usage: npx tsx src/scripts/eventImpact.ts <eventId> <planId>');
    process.exit(1);
  }

  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const [event, plan] = await Promise.all([
    db.collection('events').findOne({ _id: new ObjectId(eventId) }) as any,
    db.collection('enablementPlans').findOne({ _id: new ObjectId(planId) }) as any,
  ]);

  if (!event) { console.error('Event not found'); process.exit(1); }
  if (!plan)  { console.error('Plan not found');  process.exit(1); }

  const planAttendees: any[] = plan.planAttendees || [];
  const badgedUsers: { email: string; badges: string[] }[] = event.badgedUsers || [];
  const badgedEmails = new Set(badgedUsers.map(u => u.email.toLowerCase()));
  const totalEventBadges = badgedUsers.reduce((s: number, u: any) => s + u.badges.length, 0);

  // Split planAttendees into those who attended this event vs not
  const inEvent     = planAttendees.filter(a => a.eventIds.some((id: any) => id.toString() === eventId));
  const notInEvent  = planAttendees.filter(a => a.eventIds.every((id: any) => id.toString() !== eventId));

  // Attendees exclusive to this event (only event they attended in the plan)
  const exclusive   = inEvent.filter(a => a.eventIds.length === 1);
  // Attendees who attended this + other events
  const overlap     = inEvent.filter(a => a.eventIds.length > 1);

  // Badge stats within the event's attendees
  const inEventBadged   = inEvent.filter(a => a.badges.length > 0);
  const exclusiveBadged = exclusive.filter(a => a.badges.length > 0);

  // Total plan badges
  const totalPlanBadges = planAttendees.reduce((s: number, a: any) => s + a.badges.length, 0);

  // Score uplift: simulate removing this event from each attendee's score
  // Events component: (eventCount > 0 ? 1 + eventCount : 0)
  // If we remove this event, eventCount -= 1
  // If that drops to 0, the whole events component disappears
  let totalScoreWithEvent    = 0;
  let totalScoreWithoutEvent = 0;

  for (const a of inEvent) {
    const eventCount = a.eventIds.length;
    const badgeCount = a.badges.length;
    const scoreWith    = (eventCount > 0 ? 1 + eventCount : 0) + (badgeCount > 0 ? 2 + badgeCount : 0);
    const newCount     = eventCount - 1;
    const scoreWithout = (newCount > 0 ? 1 + newCount : 0) + (badgeCount > 0 ? 2 + badgeCount : 0);
    totalScoreWithEvent    += scoreWith;
    totalScoreWithoutEvent += scoreWithout;
  }
  const scoreUplift = totalScoreWithEvent - totalScoreWithoutEvent;

  // Conversion rate: event attendees who got a badge / total event attendees
  const conversionRate = inEvent.length > 0
    ? ((inEventBadged.length / inEvent.length) * 100).toFixed(1)
    : '0';

  // Plan-wide badge conversion for comparison
  const planBadged = planAttendees.filter((a: any) => a.badges.length > 0).length;
  const planConversionRate = planAttendees.length > 0
    ? ((planBadged / planAttendees.length) * 100).toFixed(1)
    : '0';

  // Net-new to plan: exclusive attendees who had no presence in any other plan event
  const netNew = exclusive.length;

  // Other events in plan
  const otherEvents = await db.collection('events')
    .find({ _id: { $in: plan.eventIds.filter((id: any) => id.toString() !== eventId) } })
    .toArray() as any[];

  console.log(`\n${'═'.repeat(62)}`);
  console.log(`  IMPACT ANALYSIS`);
  console.log(`  Event : ${event.name} (${event.period?.date})`);
  console.log(`  Plan  : ${plan.name}`);
  console.log(`${'═'.repeat(62)}`);

  console.log(`\nREACH`);
  console.log(`  Attendees in this event          : ${inEvent.length} of ${planAttendees.length} plan attendees (${((inEvent.length / planAttendees.length) * 100).toFixed(1)}%)`);
  console.log(`  Net-new to plan (only this event): ${netNew} (${((netNew / planAttendees.length) * 100).toFixed(1)}% of plan)`);
  console.log(`  Also attended other plan events  : ${overlap.length}`);

  console.log(`\nBADGES`);
  console.log(`  Badges earned at this event      : ${totalEventBadges}`);
  console.log(`  Total plan badges                : ${totalPlanBadges}`);
  console.log(`  This event's share               : ${totalPlanBadges > 0 ? ((totalEventBadges / totalPlanBadges) * 100).toFixed(1) : 0}%`);
  console.log(`  Unique badge types at this event : ${new Set(badgedUsers.flatMap(u => u.badges)).size}`);

  console.log(`\nCONVERSION (badge rate)`);
  console.log(`  This event's attendees           : ${inEventBadged.length}/${inEvent.length} = ${conversionRate}%`);
  console.log(`  Plan-wide rate (for comparison)  : ${planBadged}/${planAttendees.length} = ${planConversionRate}%`);
  console.log(`  Exclusive attendees who badged   : ${exclusiveBadged.length}/${exclusive.length} (${exclusive.length > 0 ? ((exclusiveBadged.length / exclusive.length) * 100).toFixed(1) : 0}%)`);

  console.log(`\nSCORE UPLIFT`);
  console.log(`  Total score across event's attendees`);
  console.log(`    With this event    : ${totalScoreWithEvent}`);
  console.log(`    Without this event : ${totalScoreWithoutEvent}`);
  console.log(`    Uplift             : +${scoreUplift} pts (${totalScoreWithEvent > 0 ? ((scoreUplift / totalScoreWithEvent) * 100).toFixed(1) : 0}% of those attendees' total score)`);
  console.log(`    Attendees whose score drops to 0 if removed: ${inEvent.filter((a: any) => {
    const newCount = a.eventIds.length - 1;
    return newCount === 0 && a.badges.length === 0;
  }).length}`);

  console.log(`\nOVERLAP WITH OTHER EVENTS`);
  if (otherEvents.length === 0) {
    console.log(`  This is the only event in the plan.`);
  } else {
    for (const oe of otherEvents) {
      const shared = inEvent.filter((a: any) =>
        a.eventIds.some((id: any) => id.toString() === oe._id.toString())
      ).length;
      const pct = inEvent.length > 0 ? ((shared / inEvent.length) * 100).toFixed(1) : '0';
      console.log(`  ↔ ${oe.name} (${oe.period?.date}): ${shared} shared attendees (${pct}% of this event)`);
    }
  }

  console.log('');
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
