/**
 * One-time data migration for the data-model consistency refactor.
 *
 * What it does:
 *  1. Rename badge fields on all event documents:
 *       report.attendees.badges            → report.attendees.totalBadges
 *       report.attendees.badged            → report.attendees.badgedAttendees
 *       report.attendees.badgesFromAttendees → report.attendees.badgesByAttendees
 *
 *  2. Seed startTime for virtual events that have zoomStats.effectiveWindow.start
 *     (best-effort; these values were inferred from peak-join time, not actual start).
 *
 *  3. Promote virtual event attendees who earned badges to premium engagement tier.
 *
 *  4. Rebuild planAttendees + compute plan stats (NPS/CSAT/betterEquipped) for all plans.
 *
 * Usage: npx tsx src/scripts/migrateDataModel.ts
 */

import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

// ─── Types (minimal) ──────────────────────────────────────────────────────────

interface EventAttendee { attendeeId: ObjectId; engagement: string }
interface AttendeeDoc { _id: ObjectId; name: string; emails: string[] }
interface BadgedUser { name: string; emails: string[]; badges: string[] }

async function main() {
  const client = new MongoClient(uri!);
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const events = db.collection('events');
    const attendees = db.collection<AttendeeDoc>('attendees');
    const plans = db.collection('enablementPlans');

    // ── Step 1: Rename badge fields ───────────────────────────────────────────
    console.log('\n[1/4] Renaming badge fields on event documents...');

    const renameResult = await events.updateMany(
      {},
      {
        $rename: {
          'report.attendees.badges': 'report.attendees.totalBadges',
          'report.attendees.badged': 'report.attendees.badgedAttendees',
          'report.attendees.badgesFromAttendees': 'report.attendees.badgesByAttendees',
        },
      }
    );
    console.log(`  Renamed fields on ${renameResult.modifiedCount} event documents.`);

    // ── Step 2: Seed startTime from effectiveWindow.start ────────────────────
    console.log('\n[2/4] Seeding startTime for virtual events with Zoom data...');

    const virtualEvents = await events.find({
      'location.virtual': true,
      'zoomStats.effectiveWindow.start': { $exists: true },
      startTime: { $exists: false },
    }).toArray();

    let seededCount = 0;
    for (const event of virtualEvents) {
      const rawStart: string = event.zoomStats?.effectiveWindow?.start;
      if (!rawStart) continue;

      // Convert "H:MM AM/PM" → "HH:MM" (24h) for the time input
      const startTime = convertTo24h(rawStart);
      if (!startTime) {
        console.log(`  Skipped ${event.name}: could not parse "${rawStart}"`);
        continue;
      }

      await events.updateOne({ _id: event._id }, { $set: { startTime } });
      seededCount++;
      console.log(`  ${event.name}: ${rawStart} → ${startTime} (approximate)`);
    }
    console.log(`  Seeded startTime on ${seededCount} events.`);

    // ── Step 3: Promote virtual badge earners to premium ──────────────────────
    console.log('\n[3/4] Promoting virtual badge earners to premium engagement...');

    const virtualWithBoth = await events.find({
      'location.virtual': true,
      'eventAttendees.0': { $exists: true },
      'badgedUsers.0': { $exists: true },
    }).toArray();

    let promotedEvents = 0;
    let promotedAttendees = 0;

    for (const event of virtualWithBoth) {
      const badgedEmails = new Set<string>(
        (event.badgedUsers as BadgedUser[] || []).flatMap((u: BadgedUser) => u.emails.map((e: string) => e.toLowerCase()))
      );

      const attendeeIds = (event.eventAttendees as EventAttendee[]).map(
        (a: EventAttendee) => new ObjectId(a.attendeeId)
      );
      const attendeeDocs = await attendees.find({ _id: { $in: attendeeIds } }).toArray();
      const emailsById = new Map(attendeeDocs.map(a => [a._id.toString(), a.emails.map((e: string) => e.toLowerCase())]));

      let changed = false;
      const updatedAttendees = (event.eventAttendees as EventAttendee[]).map((ea: EventAttendee) => {
        if (ea.engagement === 'premium') return ea;
        const emails = emailsById.get(ea.attendeeId.toString()) || [];
        const earned = emails.some((e: string) => badgedEmails.has(e));
        if (earned) { changed = true; promotedAttendees++; return { ...ea, engagement: 'premium' }; }
        return ea;
      });

      if (changed) {
        await events.updateOne({ _id: event._id }, { $set: { eventAttendees: updatedAttendees } });
        promotedEvents++;
      }
    }
    console.log(`  Promoted ${promotedAttendees} attendees across ${promotedEvents} events.`);

    // ── Step 4: Rebuild all plan attendees + compute stats ────────────────────
    console.log('\n[4/4] Rebuilding planAttendees and computing plan stats...');

    const allPlans = await plans.find({}).toArray();
    for (const plan of allPlans) {
      await recalculatePlan(db, plan);
      console.log(`  Rebuilt plan: ${plan.name}`);
    }
    console.log(`  Rebuilt ${allPlans.length} plans.`);

    console.log('\nMigration complete.');
  } finally {
    await client.close();
  }
}

// ─── Plan recalculation (mirrors lib/plans.ts logic) ─────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function recalculatePlan(db: any, plan: any) {
  const events = await db.collection('events')
    .find({ _id: { $in: plan.eventIds } })
    .toArray();

  const eventIsVirtual = new Map(events.map((e: any) => [e._id.toString(), e.location.virtual]));
  const allAttendeeIdStrs = new Set<string>();
  for (const event of events) {
    for (const ea of (event.eventAttendees || [])) {
      allAttendeeIdStrs.add(ea.attendeeId.toString());
    }
  }

  const allAttendeeIds = [...allAttendeeIdStrs].map(id => new ObjectId(id));
  const attendeeDocs: AttendeeDoc[] = allAttendeeIds.length > 0
    ? await db.collection('attendees').find({ _id: { $in: allAttendeeIds } }).toArray()
    : [];

  const attendeeById = new Map(attendeeDocs.map((a: AttendeeDoc) => [a._id.toString(), a]));
  const attendeeIdByEmail = new Map<string, string>();
  for (const a of attendeeDocs) {
    for (const email of a.emails) {
      attendeeIdByEmail.set(email.toLowerCase(), a._id.toString());
    }
  }

  const attendeeEventIds = new Map<string, Set<string>>();
  const attendeeBadges = new Map<string, Set<string>>();

  for (const event of events) {
    const eventId = event._id.toString();
    for (const ea of (event.eventAttendees || [])) {
      const aid = ea.attendeeId.toString();
      if (!attendeeEventIds.has(aid)) attendeeEventIds.set(aid, new Set());
      attendeeEventIds.get(aid)!.add(eventId);
    }
    for (const bu of (event.badgedUsers || [])) {
      let aid: string | undefined;
      for (const email of bu.emails) {
        aid = attendeeIdByEmail.get(email.toLowerCase());
        if (aid) break;
      }
      if (!aid) continue;
      if (!attendeeBadges.has(aid)) attendeeBadges.set(aid, new Set());
      for (const badge of bu.badges) attendeeBadges.get(aid)!.add(badge);
    }
  }

  const planAttendees = [];
  for (const [aid, eventIdSet] of attendeeEventIds) {
    const attendee = attendeeById.get(aid);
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
      email: attendee.emails[0] || '',
      eventIds: [...eventIdSet].map(id => new ObjectId(id)),
      badges,
      score,
      hybrid: hasVirtual && hasInPerson,
    });
  }
  planAttendees.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  // Compute plan-level satisfaction scores
  const avg = (vals: number[]) => vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const npsVals = events.map((e: any) => e.report?.nps).filter((v: any): v is number => typeof v === 'number' && v > 0);
  const csatVals = events.map((e: any) => e.report?.csat).filter((v: any): v is number => typeof v === 'number' && v > 0);
  const beVals = events.map((e: any) => e.report?.betterEquipped).filter((v: any): v is number => typeof v === 'number' && v > 0);

  const stats = {
    nps: avg(npsVals),
    csat: avg(csatVals),
    betterEquipped: avg(beVals),
    npsEventCount: npsVals.length,
    csatEventCount: csatVals.length,
    betterEquippedEventCount: beVals.length,
  };

  await db.collection('enablementPlans').updateOne(
    { _id: plan._id },
    { $set: { planAttendees, stats } }
  );
}

// ─── Time conversion helper ───────────────────────────────────────────────────

function convertTo24h(timeStr: string): string | null {
  // Handles "H:MM AM", "HH:MM AM", "H:MM:SS AM" formats
  const match = timeStr.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])/);
  if (!match) return null;
  let h = parseInt(match[1]);
  const m = parseInt(match[2]);
  const ampm = match[3].toUpperCase();
  if (ampm === 'PM' && h !== 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

main().catch(console.error);
