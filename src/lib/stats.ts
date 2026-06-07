import { getDb } from '@/lib/db';

export interface PresenterStats {
  name: string;
  role: string;
  sessionCount: number;
  totalBadges: number;
  avgBadgesPerSession: number;
  totalAttendees: number;
  badgedAttendees: number;
}

export interface SessionDetail {
  eventId: string;
  eventName: string;
  eventDate: string;
  presentationName: string;
  badges: { name: string; totalEarned: number }[];
  totalBadges: number;
}

export interface EventStats {
  nps: number;
  csat: number;
  betterEquipped: number;
  attendees: {
    total: number;
    badgedAttendees: number;
    totalBadges: number;
  };
  eventCount: number;
  presenterStats: PresenterStats[];
  sessionDetails?: SessionDetail[];
  selectedPresenter?: string;
}

export async function getEventStats(
  fiscalYear: string,
  quarter?: string,
  presenter?: string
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

  const presenterFilter = presenter && presenter !== 'All' ? presenter : undefined;

  if (events.length === 0) {
    return {
      nps: 0,
      csat: 0,
      betterEquipped: 0,
      attendees: {
        total: 0,
        badgedAttendees: 0,
        totalBadges: 0,
      },
      eventCount: 0,
      presenterStats: [],
      ...(presenterFilter ? { sessionDetails: [], selectedPresenter: presenterFilter } : {}),
    };
  }

  // Calculate averages and sums
  let totalNps = 0;
  let totalCsat = 0;
  let totalBetterEquipped = 0;
  let totalAttendees = 0;
  let totalBadgedAttendees = 0;
  let totalBadges = 0;
  let npsCount = 0;
  let csatCount = 0;
  let betterEquippedCount = 0;

  // Track presenter statistics
  const presenterMap = new Map<string, {
    role: string;
    sessionCount: number;
    totalBadges: number;
    totalAttendees: number;
    badgedAttendees: number;
    countedEventIds: Set<string>;
  }>();

  const sessionDetails: SessionDetail[] = [];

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
        totalBadgedAttendees += report.attendees.badgedAttendees || 0;
        totalBadges += report.attendees.totalBadges || 0;
      }
    }

    // Aggregate session stats by presenter
    if (event.sessions && Array.isArray(event.sessions)) {
      const eventId = event._id ? event._id.toString() : '';
      const eventTotalAttendees = event.report?.attendees?.total || 0;
      const eventBadgedAttendees = event.report?.attendees?.badgedAttendees || 0;

      for (const session of event.sessions) {
        if (session.presenter && session.presenter.name) {
          const presenterName = session.presenter.name;

          // Calculate total badges for this session
          const badges: { name: string; totalEarned: number }[] =
            session.badges && Array.isArray(session.badges)
              ? session.badges.map((b: { name?: string; totalEarned?: number }) => ({
                  name: b.name || '',
                  totalEarned: b.totalEarned || 0,
                }))
              : [];
          const sessionBadges = badges.reduce((sum, b) => sum + b.totalEarned, 0);

          if (presenterFilter && presenterName === presenterFilter) {
            sessionDetails.push({
              eventId,
              eventName: event.name || '',
              eventDate: event.period?.date || '',
              presentationName: session.presentation?.name || '',
              badges,
              totalBadges: sessionBadges,
            });
          }

          const existing = presenterMap.get(presenterName) || {
            role: session.presenter.role || '',
            sessionCount: 0,
            totalBadges: 0,
            totalAttendees: 0,
            badgedAttendees: 0,
            countedEventIds: new Set<string>(),
          };

          existing.sessionCount++;
          existing.totalBadges += sessionBadges;

          // Sum attendees once per unique event for this presenter
          if (eventId && !existing.countedEventIds.has(eventId)) {
            existing.totalAttendees += eventTotalAttendees;
            existing.badgedAttendees += eventBadgedAttendees;
            existing.countedEventIds.add(eventId);
          }

          presenterMap.set(presenterName, existing);
        }
      }
    }
  }

  // Convert presenter map to array and calculate averages
  const presenterStats: PresenterStats[] = Array.from(presenterMap.entries())
    .map(([name, stats]) => ({
      name,
      role: stats.role,
      sessionCount: stats.sessionCount,
      totalBadges: stats.totalBadges,
      avgBadgesPerSession: stats.sessionCount > 0
        ? Math.round(stats.totalBadges / stats.sessionCount)
        : 0,
      totalAttendees: stats.totalAttendees,
      badgedAttendees: stats.badgedAttendees,
    }))
    .sort((a, b) => b.totalBadges - a.totalBadges); // Sort by total badges descending

  return {
    nps: npsCount > 0 ? Math.round(totalNps / npsCount) : 0,
    csat: csatCount > 0 ? Math.round(totalCsat / csatCount) : 0,
    betterEquipped: betterEquippedCount > 0 ? Math.round(totalBetterEquipped / betterEquippedCount) : 0,
    attendees: {
      total: totalAttendees,
      badgedAttendees: totalBadgedAttendees,
      totalBadges,
    },
    eventCount: events.length,
    presenterStats,
    ...(presenterFilter
      ? {
          selectedPresenter: presenterFilter,
          sessionDetails: sessionDetails.sort((a, b) =>
            (b.eventDate || '').localeCompare(a.eventDate || '')
          ),
        }
      : {}),
  };
}
