import { WithId } from 'mongodb';
import { IEvent } from '@/server/models/event';
import { UserRole } from '@/server/models/user';
import { EventCard } from './EventCard';

interface EventsListProps {
  events: WithId<IEvent>[];
  userRole?: UserRole;
  eventsNeedingBadgeDuplicateReview?: Set<string>;
}

// Mirror the "Total" tile on the event detail page: Zoom participant count for
// virtual events, otherwise the full attendee list. `report.attendees.total` is
// only a fallback — it can go stale relative to `eventAttendees`.
function totalAttendees(event: WithId<IEvent>): number | undefined {
  if (event.zoomStats) return event.zoomStats.totalParticipants;
  if (event.eventAttendees?.length) return event.eventAttendees.length;
  return event.report?.attendees?.total;
}

export function EventsList({ events, userRole, eventsNeedingBadgeDuplicateReview = new Set() }: EventsListProps) {
  if (events.length === 0) {
    return (
      <div className="text-center py-16">
        <div className="w-16 h-16 mx-auto mb-4 bg-mongodb-mint rounded-full flex items-center justify-center">
          <svg className="w-8 h-8 text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
        <p className="text-mongodb-slate">No events found for the selected filters.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {events.map((event) => (
        <EventCard
          key={event._id.toString()}
          event={{
            _id: event._id.toString(),
            name: event.name,
            type: event.type,
            location: event.location,
            period: event.period,
            report: { ...event.report, attendees: { ...event.report?.attendees, total: totalAttendees(event) } },
            sessionsCount: event.sessions?.length ?? 0,
            noAttendeeList: event.attendeeListSource === 'no-roster' || (!event.attendeeListSource && !event.eventAttendees?.length),
            needsMatchReview: (event.possibleMatches?.length ?? 0) > 0,
            needsBadgeDuplicateReview: eventsNeedingBadgeDuplicateReview.has(event._id.toString()),
            attendeeListSource: event.attendeeListSource ??
              (event.attendeeListImported === true || event.zoomStats ? 'imported' :
                event.attendeeListImported === false ? 'badge-derived' : event.eventAttendees?.length ? 'unknown' : 'no-roster'),
          }}
          userRole={userRole}
        />
      ))}
    </div>
  );
}
