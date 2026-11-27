/**
 * Pre-migration stats snapshot.
 * Run before any data model changes or re-calculations.
 * Output is saved to scripts/snapshots/pre-migration-<timestamp>.json
 *
 * Usage: npx tsx src/scripts/snapshotStats.ts
 */

import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

// ─── Types (minimal, just what we need) ──────────────────────────────────────

interface BadgeEntry { name: string; link?: string; totalEarned: number }
interface Session { _id: ObjectId; badges?: BadgeEntry[] }
interface EventReport {
  nps?: number;
  csat?: number;
  betterEquipped?: number;
  attendees?: {
    total?: number;
    // Pre-migration field names.
    badged?: number;
    badges?: number;
    badgesFromAttendees?: number;
    // Post-migration equivalents; both spellings can appear depending on
    // whether this snapshot runs before or after migrateDataModel.
    badgedAttendees?: number;
    totalBadges?: number;
    badgesByAttendees?: number;
  };
}
interface EventDoc {
  _id: ObjectId;
  name: string;
  type: string;
  status: string;
  'period'?: { date?: string; fiscalYear?: string; quarter?: string };
  location?: { virtual?: boolean; city?: string; country?: string; region?: string };
  report?: EventReport;
  sessions?: Session[];
  eventAttendees?: { attendeeId: ObjectId; engagement: string }[];
  badgedUsers?: { name: string; emails: string[]; badges: string[] }[];
  zoomStats?: { effectiveWindow?: { start?: string; end?: string }; totalParticipants?: number };
}
interface PlanAttendee {
  attendeeId: ObjectId;
  name: string;
  email: string;
  eventIds: ObjectId[];
  badges: string[];
  score: number;
  hybrid?: boolean;
}
interface PlanDoc {
  _id: ObjectId;
  name: string;
  eventIds: ObjectId[];
  planAttendees?: PlanAttendee[];
  createdAt?: Date;
}

// ─── Snapshot builders ────────────────────────────────────────────────────────

function snapshotSession(s: Session) {
  return {
    id: s._id?.toString() ?? null,
    hasBadgeLink: (s.badges ?? []).some(b => !!b.link),
    badgeCount: s.badges?.length ?? 0,
    badges: (s.badges ?? []).map(b => ({
      name: b.name,
      totalEarned: b.totalEarned ?? 0,
    })),
    totalEarnedAcrossBadges: (s.badges ?? []).reduce((sum, b) => sum + (b.totalEarned ?? 0), 0),
  };
}

function snapshotEvent(e: EventDoc) {
  const sessions = e.sessions ?? [];
  const totalBadgesFromSessions = sessions
    .flatMap(s => s.badges ?? [])
    .reduce((sum, b) => sum + (b.totalEarned ?? 0), 0);

  const engagementCounts = { premium: 0, meaningful: 0, low: 0, registered: 0 };
  for (const ea of e.eventAttendees ?? []) {
    const tier = ea.engagement as keyof typeof engagementCounts;
    if (tier in engagementCounts) engagementCounts[tier]++;
  }

  return {
    id: e._id.toString(),
    name: e.name,
    type: e.type,
    status: e.status,
    fiscalYear: e.period?.fiscalYear ?? null,
    quarter: e.period?.quarter ?? null,
    date: e.period?.date ?? null,
    isVirtual: e.location?.virtual ?? false,
    region: e.location?.region ?? null,
    // report fields
    report: {
      nps: e.report?.nps ?? null,
      csat: e.report?.csat ?? null,
      betterEquipped: e.report?.betterEquipped ?? null,
      attendees_total: e.report?.attendees?.total ?? null,
      attendees_badgedAttendees: e.report?.attendees?.badgedAttendees ?? null,
      attendees_totalBadges: e.report?.attendees?.totalBadges ?? null,
      attendees_badgesByAttendees: e.report?.attendees?.badgesByAttendees ?? null,
    },
    // computed from stored data for cross-check
    computed: {
      sessionCount: sessions.length,
      sessionsWithBadgeLinks: sessions.filter(s => (s.badges ?? []).some(b => !!b.link)).length,
      totalBadgesFromSessions,         // sum of session.badges[].totalEarned
      badgedUsersCount: e.badgedUsers?.length ?? 0,  // raw from skills DB
      eventAttendeesCount: e.eventAttendees?.length ?? 0,
      engagementCounts,
    },
    // zoom (virtual only)
    zoomStats: e.zoomStats ? {
      totalParticipants: e.zoomStats.totalParticipants ?? null,
      effectiveWindowStart: e.zoomStats.effectiveWindow?.start ?? null,
      effectiveWindowEnd: e.zoomStats.effectiveWindow?.end ?? null,
    } : null,
    sessions: sessions.map(snapshotSession),
  };
}

function snapshotPlan(p: PlanDoc, events: EventDoc[]) {
  const planEvents = events.filter(e => p.eventIds.some(id => id.toString() === e._id.toString()));

  const totalAttendees = p.planAttendees?.length ?? 0;
  const badgedAttendees = p.planAttendees?.filter(a => a.badges.length > 0).length ?? 0;
  const hybridAttendees = p.planAttendees?.filter(a => a.hybrid).length ?? 0;
  const multiEventAttendees = p.planAttendees?.filter(a => a.eventIds.length > 1).length ?? 0;
  const totalBadges = planEvents.reduce((sum, e) => sum + (e.report?.attendees?.totalBadges ?? 0), 0);

  const npsValues = planEvents.map(e => e.report?.nps).filter(v => v != null && v > 0) as number[];
  const csatValues = planEvents.map(e => e.report?.csat).filter(v => v != null && v > 0) as number[];
  const beValues = planEvents.map(e => e.report?.betterEquipped).filter(v => v != null && v > 0) as number[];

  const avg = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

  return {
    id: p._id.toString(),
    name: p.name,
    eventCount: p.eventIds.length,
    eventIds: p.eventIds.map(id => id.toString()),
    planAttendees: {
      total: totalAttendees,
      badged: badgedAttendees,
      hybrid: hybridAttendees,
      multiEvent: multiEventAttendees,
    },
    totalBadges,
    // scores computed from linked events (pre-migration formula, for comparison)
    computedScores: {
      nps: avg(npsValues),
      npsEventCount: npsValues.length,
      csat: avg(csatValues),
      csatEventCount: csatValues.length,
      betterEquipped: avg(beValues),
      beEventCount: beValues.length,
    },
    scoreDistribution: p.planAttendees?.reduce(
      (acc, a) => {
        acc.min = Math.min(acc.min, a.score);
        acc.max = Math.max(acc.max, a.score);
        acc.sum += a.score;
        return acc;
      },
      { min: Infinity, max: -Infinity, sum: 0 }
    ) ?? null,
  };
}

// ─── Global aggregates ────────────────────────────────────────────────────────

function globalSummary(events: EventDoc[]) {
  const withNps = events.filter(e => (e.report?.nps ?? 0) > 0);
  const withCsat = events.filter(e => (e.report?.csat ?? 0) > 0);
  const withBe = events.filter(e => (e.report?.betterEquipped ?? 0) > 0);
  const avg = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

  const totalBadgeEarners = events.reduce((sum, e) => sum + (e.badgedUsers?.length ?? 0), 0);
  const totalBadges = events.reduce((sum, e) => sum + (e.report?.attendees?.totalBadges ?? 0), 0);
  const totalAttendees = events.reduce((sum, e) => sum + (e.report?.attendees?.total ?? 0), 0);
  const totalBadged = events.reduce((sum, e) => sum + (e.report?.attendees?.badgedAttendees ?? 0), 0);

  const sessionCount = events.reduce((sum, e) => sum + (e.sessions?.length ?? 0), 0);
  const sessionsWithLinks = events.reduce(
    (sum, e) => sum + (e.sessions?.filter(s => (s.badges ?? []).some(b => !!b.link)).length ?? 0), 0
  );

  const byFY: Record<string, { events: number; badges: number; badged: number; attendees: number }> = {};
  for (const e of events) {
    const fy = e.period?.fiscalYear ?? 'unknown';
    if (!byFY[fy]) byFY[fy] = { events: 0, badges: 0, badged: 0, attendees: 0 };
    byFY[fy].events++;
    byFY[fy].badges += e.report?.attendees?.totalBadges ?? 0;
    byFY[fy].badged += e.report?.attendees?.badgedAttendees ?? 0;
    byFY[fy].attendees += e.report?.attendees?.total ?? 0;
  }

  return {
    eventCount: events.length,
    virtualEventCount: events.filter(e => e.location?.virtual).length,
    inPersonEventCount: events.filter(e => !e.location?.virtual).length,
    sessionCount,
    sessionsWithBadgeLinks: sessionsWithLinks,
    totalAttendees,
    totalBadged,
    totalBadges,
    totalBadgeEarners,        // raw from badgedUsers[] across all events
    avgNps: avg(withNps.map(e => e.report!.nps!)),
    avgCsat: avg(withCsat.map(e => e.report!.csat!)),
    avgBetterEquipped: avg(withBe.map(e => e.report!.betterEquipped!)),
    eventsWithNps: withNps.length,
    eventsWithCsat: withCsat.length,
    eventsWithBetterEquipped: withBe.length,
    byFiscalYear: byFY,
  };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const client = new MongoClient(uri!);

  try {
    await client.connect();
    const db = client.db(DB_NAME);

    console.log('Fetching events...');
    const events = await db.collection<EventDoc>('events').find({}).toArray();

    console.log('Fetching plans...');
    const plans = await db.collection<PlanDoc>('enablementPlans').find({}).toArray();

    console.log(`Found ${events.length} events, ${plans.length} plans`);

    const snapshot = {
      capturedAt: new Date().toISOString(),
      summary: globalSummary(events),
      events: events.map(snapshotEvent),
      plans: plans.map(p => snapshotPlan(p, events)),
    };

    // Save to file
    const dir = join(process.cwd(), 'src', 'scripts', 'snapshots');
    mkdirSync(dir, { recursive: true });
    const filename = `pre-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const filepath = join(dir, filename);
    writeFileSync(filepath, JSON.stringify(snapshot, null, 2));

    console.log(`\nSnapshot saved to: src/scripts/snapshots/${filename}`);
    console.log('\n=== SUMMARY ===');
    const s = snapshot.summary;
    console.log(`Events:          ${s.eventCount} (${s.virtualEventCount} virtual, ${s.inPersonEventCount} in-person)`);
    console.log(`Sessions:        ${s.sessionCount} (${s.sessionsWithBadgeLinks} with badge links)`);
    console.log(`Total attendees: ${s.totalAttendees}`);
    console.log(`Badged:          ${s.totalBadged}`);
    console.log(`Total badges:    ${s.totalBadges}`);
    console.log(`Badge earners:   ${s.totalBadgeEarners} (raw from skills DB)`);
    console.log(`Avg NPS:         ${s.avgNps?.toFixed(1) ?? 'n/a'} (${s.eventsWithNps} events)`);
    console.log(`Avg CSAT:        ${s.avgCsat?.toFixed(1) ?? 'n/a'} (${s.eventsWithCsat} events)`);
    console.log(`Avg BetterEq:    ${s.avgBetterEquipped?.toFixed(1) ?? 'n/a'} (${s.eventsWithBetterEquipped} events)`);
    console.log(`Plans:           ${plans.length}`);
    console.log('\nBy Fiscal Year:');
    for (const [fy, data] of Object.entries(s.byFiscalYear).sort()) {
      console.log(`  ${fy}: ${data.events} events, ${data.attendees} attendees, ${data.badged} badged, ${data.badges} badges`);
    }

  } finally {
    await client.close();
  }
}

main().catch(console.error);
