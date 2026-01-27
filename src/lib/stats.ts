import { getDb } from '@/lib/db';

export interface EventStats {
  nps: number;
  csat: number;
  betterEquipped: number;
  attendees: {
    total: number;
    badged: number;
    badges: number;
  };
  eventCount: number;
}

export async function getEventStats(
  fiscalYear: string,
  quarter?: string
): Promise<EventStats> {
  const db = await getDb();

  const filter: Record<string, string> = {
    'period.fiscalYear': fiscalYear,
  };

  if (quarter && quarter !== 'All') {
    filter['period.quarter'] = quarter;
  }

  const events = await db
    .collection('events')
    .find(filter)
    .toArray();

  if (events.length === 0) {
    return {
      nps: 0,
      csat: 0,
      betterEquipped: 0,
      attendees: {
        total: 0,
        badged: 0,
        badges: 0,
      },
      eventCount: 0,
    };
  }

  // Calculate averages and sums
  let totalNps = 0;
  let totalCsat = 0;
  let totalBetterEquipped = 0;
  let totalAttendees = 0;
  let totalBadged = 0;
  let totalBadges = 0;
  let npsCount = 0;
  let csatCount = 0;
  let betterEquippedCount = 0;

  for (const event of events) {
    const report = event.report;

    if (report) {
      // For averages, only count events that have the metric
      if (report.nps !== undefined && report.nps > 0) {
        totalNps += report.nps;
        npsCount++;
      }

      if (report.csat !== undefined && report.csat > 0) {
        totalCsat += report.csat;
        csatCount++;
      }

      if (report.betterEquipped !== undefined && report.betterEquipped > 0) {
        totalBetterEquipped += report.betterEquipped;
        betterEquippedCount++;
      }

      // For sums, count all
      if (report.attendees) {
        totalAttendees += report.attendees.total || 0;
        totalBadged += report.attendees.badged || 0;
        totalBadges += report.attendees.badges || 0;
      }
    }
  }

  return {
    nps: npsCount > 0 ? Math.round(totalNps / npsCount) : 0,
    csat: csatCount > 0 ? Math.round(totalCsat / csatCount) : 0,
    betterEquipped: betterEquippedCount > 0 ? Math.round(totalBetterEquipped / betterEquippedCount) : 0,
    attendees: {
      total: totalAttendees,
      badged: totalBadged,
      badges: totalBadges,
    },
    eventCount: events.length,
  };
}
