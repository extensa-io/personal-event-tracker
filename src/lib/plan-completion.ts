import type { WithId } from 'mongodb';
import type { IEvent } from '@/server/models/event';
import type { IPlanAttendee } from '@/server/models/enablementPlan';

export interface PlanCompletion {
  count: number;
  eventCount: number;
  badgeCount: number;
  score: number;
}

/** Completion uses event IDs and distinct session badge names, not a score threshold.
 * Repeated badges across sessions/events only count once, as in plan scoring.
 * Include configured badges even when nobody has earned them yet.
 */
export function computePlanCompletion(
  events: WithId<IEvent>[],
  attendees: IPlanAttendee[]
): PlanCompletion {
  const requiredEventIds = new Set(events.map(e => e._id.toString()));
  const requiredBadges = new Set(events.flatMap(e =>
    (e.sessions || []).flatMap(s => (s.badges || []).map(b => b.name).filter(Boolean))
  ));
  const eventCount = requiredEventIds.size;
  const badgeCount = requiredBadges.size;
  const completedIds = new Set<string>();

  // An empty scope or a plan with no badges cannot have badge completers.
  if (eventCount > 0 && badgeCount > 0) {
    for (const attendee of attendees) {
      const attended = new Set(attendee.eventIds.map(id => id.toString()));
      const earned = new Set(attendee.badges);
      if ([...requiredEventIds].every(id => attended.has(id)) &&
          [...requiredBadges].every(name => earned.has(name))) {
        completedIds.add(attendee.attendeeId.toString());
      }
    }
  }

  return {
    count: completedIds.size,
    eventCount,
    badgeCount,
    score: (eventCount > 0 ? 1 + eventCount : 0) + (badgeCount > 0 ? 2 + badgeCount : 0),
  };
}
