import { WithId } from 'mongodb';
import { IEvent } from '@/server/models/event';

interface EventsListProps {
  events: WithId<IEvent>[];
}

export function EventsList({ events }: EventsListProps) {
  if (events.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500">
        No events found for the selected filters.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {events.map((event) => (
        <div
          key={event._id.toString()}
          className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm hover:shadow-md transition-shadow"
        >
          <div className="flex justify-between items-start">
            <div>
              <h3 className="text-lg font-semibold text-gray-900">{event.name}</h3>
              <p className="text-sm text-gray-600 mt-1">
                {event.location.city}, {event.location.country}
              </p>
            </div>
            <div className="text-right">
              <span className="inline-block px-2 py-1 text-xs font-medium bg-blue-100 text-blue-800 rounded">
                {event.period.fiscalYear} {event.period.quarter}
              </span>
              <p className="text-sm text-gray-500 mt-1">{event.period.date}</p>
            </div>
          </div>

          {event.report && (
            <div className="mt-4 flex gap-6 text-sm">
              {event.report.attendees?.badged !== undefined && (
                <div>
                  <span className="text-gray-500">Badges:</span>{' '}
                  <span className="font-medium">{event.report.attendees.badged}</span>
                </div>
              )}
              {event.report.nps !== undefined && (
                <div>
                  <span className="text-gray-500">NPS:</span>{' '}
                  <span className="font-medium">{event.report.nps}</span>
                </div>
              )}
              {event.report.csat !== undefined && (
                <div>
                  <span className="text-gray-500">CSAT:</span>{' '}
                  <span className="font-medium">{event.report.csat}</span>
                </div>
              )}
              {event.report.attendees?.total !== undefined && (
                <div>
                  <span className="text-gray-500">Attendees:</span>{' '}
                  <span className="font-medium">{event.report.attendees.total}</span>
                </div>
              )}
            </div>
          )}

          {event.sessions && event.sessions.length > 0 && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <p className="text-sm text-gray-500">
                {event.sessions.length} session{event.sessions.length !== 1 ? 's' : ''}
              </p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
