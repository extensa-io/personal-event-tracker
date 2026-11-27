import { getCurrentPeriod } from '@/lib/fiscal-year';

/**
 * Strips the per-event data from an event so it can seed a new one.
 *
 * Duplicating an event is a way to reuse its shape: the type, the location, the
 * language, the agenda of sessions, the reusable delivery material. Everything
 * that describes how *that specific run* went belongs to that run alone, and
 * carrying it into a new event would report numbers nobody measured.
 *
 * Dropped:
 *  - report scores (NPS, CSAT, better equipped) and every attendee count
 *  - reviews and insights, which are quotes from named people
 *  - imported attendee state: eventAttendees, attendeeListImported, attendeeListSource, badgedUsers, zoomStats
 *  - badge match state: possibleMatches, unlinkedEarners, rejectedMatches, badgeEarnerAssignments
 *  - session links and badge links, which point at one skills-platform
 *    delivery; a refresh on the copy would otherwise pull the old event's
 *    earners
 *  - the whole period: the date is blanked and the fiscal year and quarter are
 *    reset to the current ones, since a copy is a new run happening now rather
 *    than whenever the source event ran
 *
 * Kept: name, type, status, timing, location, language, landing page, files,
 * and each session's presentation and presenter.
 */

interface DuplicatableSession {
  presentation?: { _id?: string; name: string };
  presenter?: { _id?: string; name: string; role: string };
  link?: string;
  badges?: { name: string; link: string; totalEarned: number }[];
}

interface DuplicatableEvent {
  period: { date: string; fiscalYear: string; quarter: string };
  report?: unknown;
  sessions?: DuplicatableSession[];
  eventAttendees?: unknown;
  attendeeIdentityRevision?: unknown;
  badgeEmailConflicts?: unknown;
  badgeDuplicateReviewGroups?: unknown;
  attendeeListImported?: unknown;
  attendeeListSource?: unknown;
  badgedUsers?: unknown;
  zoomStats?: unknown;
  possibleMatches?: unknown;
  unlinkedEarners?: unknown;
  rejectedMatches?: unknown;
  badgeEarnerAssignments?: unknown;
  [key: string]: unknown;
}

const EMPTY_REPORT = {
  nps: 0,
  csat: 0,
  betterEquipped: 0,
  attendees: {
    total: 0,
    badgedAttendees: 0,
    totalBadges: 0,
    badgesByAttendees: 0,
  },
  reviews: [],
  insights: [],
};

export function stripPerEventData<T extends DuplicatableEvent>(event: T): T {
  const {
    eventAttendees: _eventAttendees,
    attendeeIdentityRevision: _attendeeIdentityRevision,
    badgeEmailConflicts: _badgeEmailConflicts,
    badgeDuplicateReviewGroups: _badgeDuplicateReviewGroups,
    attendeeListImported: _attendeeListImported,
    attendeeListSource: _attendeeListSource,
    badgedUsers: _badgedUsers,
    zoomStats: _zoomStats,
    possibleMatches: _possibleMatches,
    unlinkedEarners: _unlinkedEarners,
    rejectedMatches: _rejectedMatches,
    badgeEarnerAssignments: _badgeEarnerAssignments,
    ...rest
  } = event;

  return {
    ...rest,
    period: { date: '', ...getCurrentPeriod() },
    report: EMPTY_REPORT,
    sessions: (event.sessions || []).map((session) => ({
      ...session,
      link: '',
      badges: [],
    })),
  } as unknown as T;
}
