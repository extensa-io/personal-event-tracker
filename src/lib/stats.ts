import type { IAttendee } from '@/server/models/attendee';
import { canonicalResolver } from '@/lib/attendees/projections';
import { getDb } from '@/lib/db';
import { applyPresenterFilter, scopedEventsFromSnapshot } from '@/lib/report-scope';
import type { IEvent } from '@/server/models/event';
import type { IEnablementPlan } from '@/server/models/enablementPlan';
import { canonicalAuthorityEnabled, readCanonicalScope, requireCanonicalReady, rescopeCanonicalSnapshot } from '@/lib/attendees/authority';

export interface PresentedCounts {
  timesPresented: number;
  inPerson: number;
  virtual: number;
}

function emptyPresentedCounts(): PresentedCounts {
  return { timesPresented: 0, inPerson: 0, virtual: 0 };
}

function addPresented(counts: PresentedCounts, isVirtual: boolean, amount = 1) {
  counts.timesPresented += amount;
  counts[isVirtual ? 'virtual' : 'inPerson'] += amount;
}

export interface EventCounts {
  total: number;
  inPerson: number;
  virtual: number;
}

export interface PresenterStats {
  name: string;
  role: string;
  sessionCount: number;
  presented: PresentedCounts;
  totalBadges: number;
  avgBadgesPerSession: number;
  totalAttendees: number;
  badgedAttendees: number;
}

export interface SessionDetail extends PresentedCounts {
  presentationName: string;
}

export interface EventStats {
  nps: number;
  csat: number;
  betterEquipped: number;
  attendees: {
    total: number;
    handsOn: number;
    unique: number;
    badgedAttendees: number;
    totalBadges: number;
  };
  canonical?: { uniqueParticipants: number; unresolvedIdentities: number };
  eventCount: number;
  enablementPlanCount: number;
  presented: PresentedCounts;
  eventTotals: EventCounts;
  eventsByRegion: (EventCounts & { region: string })[];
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

  const periodEvents = await db
    .collection<IEvent>('events')
    .find(filter)
    .toArray();

  const presenterFilter = presenter && presenter !== 'All' ? presenter : undefined;
  // Use one scope for the cards and tables. Attendance and surveys stay
  // event-level; the shared presenter filter rescopes badge earners to sessions.
  const snapshot = canonicalAuthorityEnabled() ? await readCanonicalScope(filter, presenterFilter) : null;
  const events = snapshot ? scopedEventsFromSnapshot(snapshot) : await applyPresenterFilter(periodEvents, presenterFilter);

  if (events.length === 0) {
    return {
      nps: 0,
      csat: 0,
      betterEquipped: 0,
      attendees: {
        total: 0,
        handsOn: 0,
        unique: 0,
        badgedAttendees: 0,
        totalBadges: 0,
      },
      eventCount: 0,
      enablementPlanCount: 0,
      presented: emptyPresentedCounts(),
      eventTotals: { total: 0, inPerson: 0, virtual: 0 },
      eventsByRegion: [],
      presenterStats: [],
      ...(presenterFilter ? { sessionDetails: [], selectedPresenter: presenterFilter } : {}),
    };
  }

  // Count each plan once if any of its events survives all selected filters.
  const selectedIds = new Set(events.map(e => String(e._id)));
  const enablementPlanCount = snapshot ? snapshot.plans.filter(p => p.eventIds.some(id => selectedIds.has(String(id)))).length
    : await db.collection<IEnablementPlan>('enablementPlans').countDocuments({ eventIds: { $in: events.map(event => event._id) } });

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
    presented: PresentedCounts;
    totalBadges: number;
    totalAttendees: number;
    badgedAttendees: number;
    countedEventIds: Set<string>;
  }>();

  const sessionCountByPresentation = new Map<string, PresentedCounts>();
  const presented = emptyPresentedCounts();
  const eventTotals: EventCounts = { total: 0, inPerson: 0, virtual: 0 };
  const regionMap = new Map<string, EventCounts>();

  for (const event of events) {
    const report = event.report;
    const isVirtual = event.location?.virtual === true;
    const region = event.location?.region || 'Unknown';
    const regionCounts = regionMap.get(region) || { total: 0, inPerson: 0, virtual: 0 };
    addPresented(presented, isVirtual, event.sessionCount);
    eventTotals.total++;
    eventTotals[isVirtual ? 'virtual' : 'inPerson']++;
    regionCounts.total++;
    regionCounts[isVirtual ? 'virtual' : 'inPerson']++;
    regionMap.set(region, regionCounts);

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
        // Session totals are raw platform counts. Use the filtered earner list
        // for presenter-scoped totals so staff badges stay excluded, just as
        // they are in the event's stored report total.
        totalBadges += presenterFilter && !canonicalAuthorityEnabled()
          ? (event.badgedUsers || []).reduce((sum, user) => sum + user.badges.length, 0)
          : report.attendees.totalBadges || 0;
      }
    }

    // Aggregate session stats by presenter
    if (event.sessions && Array.isArray(event.sessions)) {
      const eventId = event._id ? event._id.toString() : '';
      const eventTotalAttendees = event.report?.attendees?.total || 0;
      const eventBadgedAttendees = event.report?.attendees?.badgedAttendees || 0;

      for (const session of event.sessions) {
        if (presenterFilter && session.presenter?.name !== presenterFilter) continue;
        if (session.presenter && session.presenter.name) {
          const presenterName = session.presenter.name;

          // Calculate total badges for this session
          const sessionBadges =
            session.badges && Array.isArray(session.badges)
              ? session.badges.reduce(
                  (sum: number, b: { totalEarned?: number }) => sum + (b.totalEarned || 0),
                  0
                )
              : 0;

          if (presenterFilter && presenterName === presenterFilter) {
            const presentationName = session.presentation?.name || '(Untitled)';
            const counts = sessionCountByPresentation.get(presentationName) || emptyPresentedCounts();
            addPresented(counts, isVirtual);
            sessionCountByPresentation.set(presentationName, counts);
          }

          const existing = presenterMap.get(presenterName) || {
            role: session.presenter.role || '',
            sessionCount: 0,
            presented: emptyPresentedCounts(),
            totalBadges: 0,
            totalAttendees: 0,
            badgedAttendees: 0,
            countedEventIds: new Set<string>(),
          };

          existing.sessionCount++;
          addPresented(existing.presented, isVirtual);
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

  let canonicalSummary: EventStats['canonical'];
  if (snapshot) {
    const canonical = snapshot;
    requireCanonicalReady(canonical.projections);
    totalAttendees = canonical.metrics.attendanceOccurrences;
    totalBadgedAttendees = canonical.metrics.badgedAttendees;
    totalBadges = canonical.metrics.totalBadges;
    canonicalSummary = { uniqueParticipants: canonical.metrics.uniqueParticipants, unresolvedIdentities: canonical.metrics.unresolvedIdentities };
    for (const [name, entry] of presenterMap) {
      const scoped = rescopeCanonicalSnapshot({ ...snapshot, events: snapshot.events.filter(e => selectedIds.has(String(e._id))) }, name);
      requireCanonicalReady(scoped.projections);
      entry.totalBadges = scoped.metrics.totalBadges;
      entry.badgedAttendees = scoped.metrics.badgedAttendees;
      entry.totalAttendees = scoped.metrics.attendanceOccurrences;
    }
  }

  let uniqueAttendees = snapshot?.metrics.uniqueParticipants ?? 0;
  if (!snapshot) {
    const profiles = await db.collection<IAttendee>('attendees').find().toArray();
    const resolve = canonicalResolver(profiles);
    const ids = new Set<string>();
    for (const event of events) {
      // Badge usage and unknown legacy provenance do not prove attendance.
      if (!(event.zoomStats || event.attendeeListSource === 'imported' || event.attendeeListImported === true)) continue;
      for (const row of event.eventAttendees ?? []) {
        if (row.engagement === 'registered') continue;
        ids.add(String(resolve(row.attendeeId)));
      }
    }
    uniqueAttendees = ids.size;
  }

  // Convert presenter map to array and calculate averages
  const presenterStats: PresenterStats[] = Array.from(presenterMap.entries())
    .map(([name, stats]) => ({
      name,
      role: stats.role,
      sessionCount: stats.sessionCount,
      presented: stats.presented,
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
      unique: uniqueAttendees,
      // Event-level attendance occurrences, once per qualifying event. Do not
      // multiply by hands-on sessions or claim session-specific participation.
      handsOn: events.filter(event => event.sessions?.some(session => session.handsOn === true))
        .reduce((sum, event) => sum + (event.report?.attendees?.total ?? 0), 0),
      badgedAttendees: totalBadgedAttendees,
      totalBadges,
    },
    ...(canonicalSummary ? { canonical: canonicalSummary } : {}),
    eventCount: events.length,
    enablementPlanCount,
    presented,
    eventTotals,
    eventsByRegion: Array.from(regionMap, ([region, counts]) => ({ region, ...counts }))
      .sort((a, b) => a.region.localeCompare(b.region)),
    presenterStats,
    ...(presenterFilter
      ? {
          selectedPresenter: presenterFilter,
          sessionDetails: Array.from(sessionCountByPresentation.entries())
            .map(([presentationName, counts]) => ({ presentationName, ...counts }))
            .sort((a, b) =>
              b.timesPresented - a.timesPresented ||
              a.presentationName.localeCompare(b.presentationName)
            ),
        }
      : {}),
  };
}
