'use client';

import { useState } from 'react';
import Link from 'next/link';
import { DeleteEventModal } from './DeleteEventModal';
import { UserRole } from '@/server/models/user';
import { canEditContent, canDeleteContent } from '@/lib/client/permissions';

interface EventCardProps {
  event: {
    _id: string;
    name: string;
    type: string;
    location: { virtual?: boolean; city: string; country: string; region: string };
    period: { date: string; fiscalYear: string; quarter: string };
    report?: {
      csat?: number;
      attendees?: { total?: number; badgedAttendees?: number; totalBadges?: number };
    };
    sessions?: unknown[];
    noAttendeeList?: boolean;
    attendeeListSource?: 'imported' | 'badge-derived' | 'no-roster' | 'unknown';
    needsMatchReview?: boolean;
    needsBadgeDuplicateReview?: boolean;
  };
  userRole?: UserRole;
}

export function EventCard({ event, userRole }: EventCardProps) {
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  return (
    <>
      <div className="bg-white rounded-xl p-6 border border-gray-100 hover:border-mongodb-green/30 hover:shadow-lg hover:shadow-mongodb-green/5 transition-all duration-200">
        <div className="flex justify-between items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-2 mb-1 flex-wrap">
              <Link href={`/events/${event._id}`}>
                <h3 className="text-base sm:text-lg font-semibold text-mongodb-evergreen hover:text-mongodb-forest transition-colors cursor-pointer">
                  {event.name}
                </h3>
              </Link>
              {event.attendeeListSource === 'imported' && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full shrink-0 bg-blue-100 text-blue-800" title="Attendee roster imported from a guest list or Zoom export">
                  Imported roster
                </span>
              )}
              {event.attendeeListSource === 'no-roster' && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full shrink-0 bg-gray-100 text-gray-700" title="No attendee list exists for this event">
                  No roster
                </span>
              )}
              {event.attendeeListSource === 'badge-derived' && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full shrink-0 bg-gray-100 text-gray-700" title="No attendee roster was imported; attendee data is derived from badge earners">
                  Badges only
                </span>
              )}
              {event.attendeeListSource === 'unknown' && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full shrink-0 bg-gray-100 text-gray-700" title="Legacy event: attendee roster provenance cannot be verified">
                  Source unknown
                </span>
              )}
              {event.needsMatchReview && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full shrink-0 bg-amber-100 text-amber-800" title="Possible badge-earner matches need review">
                  Match review
                </span>
              )}
              {event.needsBadgeDuplicateReview && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full shrink-0 bg-orange-100 text-orange-800" title="Multiple badge-earner identities match the same attendee">
                  Badge review
                </span>
              )}
            </div>
            {/* Period info: shown below title on mobile, hidden on sm (shown in the right column) */}
            <div className="flex items-center gap-2 sm:hidden mb-1">
              <span className="inline-flex items-center px-2 py-0.5 text-xs font-semibold bg-mongodb-mint text-mongodb-forest rounded-full">
                {event.period.fiscalYear} {event.period.quarter}
              </span>
              <span className="text-xs text-mongodb-slate">{event.period.date}</span>
            </div>
            <p className="text-sm text-mongodb-slate">
              {event.location.virtual ? 'Virtual' : `${event.location.city}, ${event.location.country}`}
            </p>
          </div>
          <div className="flex items-start gap-2 shrink-0">
            {/* Period info: hidden on mobile (shown inline above), visible on sm+ */}
            <div className="hidden sm:flex flex-col items-end gap-1.5">
              <span className="inline-flex items-center px-3 py-1 text-xs font-semibold bg-mongodb-mint text-mongodb-forest rounded-full whitespace-nowrap">
                {event.period.fiscalYear} {event.period.quarter}
              </span>
              <span className="text-sm text-mongodb-slate">{event.period.date}</span>
            </div>
            {(canEditContent(userRole) || canDeleteContent(userRole)) && (
              <div className="flex items-center gap-1">
                {canEditContent(userRole) && (
                  <>
                    <Link
                      href={`/events/${event._id}/edit`}
                      className="p-2 text-mongodb-slate hover:text-mongodb-forest hover:bg-mongodb-mint rounded-lg transition-colors"
                      title="Edit event"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </Link>
                    <Link
                      href={`/events/new?duplicate=${event._id}`}
                      className="p-2 text-mongodb-slate hover:text-mongodb-forest hover:bg-mongodb-mint rounded-lg transition-colors"
                      title="Duplicate event"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                    </Link>
                  </>
                )}
                {canDeleteContent(userRole) && (
                  <button
                    onClick={() => setShowDeleteModal(true)}
                    className="p-2 text-mongodb-slate hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                    title="Delete event"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {event.report && (
          <div className="mt-5 pt-5 border-t border-gray-100 flex flex-wrap gap-6">
            {event.report.csat !== undefined && (
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                  <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                </div>
                <div>
                  <p className="text-xs text-mongodb-slate">CSAT</p>
                  <p className="text-sm font-semibold text-mongodb-evergreen">{event.report.csat}%</p>
                </div>
              </div>
            )}
            {event.report.attendees?.total !== undefined && event.report.attendees.total > 0 && (
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                  <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M13 6a3 3 0 11-6 0 3 3 0 016 0zM18 8a2 2 0 11-4 0 2 2 0 014 0zM14 15a4 4 0 00-8 0v3h8v-3zM6 8a2 2 0 11-4 0 2 2 0 014 0zM16 18v-3a5.972 5.972 0 00-.75-2.906A3.005 3.005 0 0119 15v3h-3zM4.75 12.094A5.973 5.973 0 004 15v3H1v-3a3 3 0 013.75-2.906z" />
                  </svg>
                </div>
                <div>
                  <p className="text-xs text-mongodb-slate">Attendees</p>
                  <p className="text-sm font-semibold text-mongodb-evergreen">{event.report.attendees.total}</p>
                </div>
              </div>
            )}
            {event.report.attendees?.badgedAttendees !== undefined && event.report.attendees.badgedAttendees > 0 && (
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                  <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                  </svg>
                </div>
                <div>
                  <p className="text-xs text-mongodb-slate">Badged Attendees</p>
                  <p className="text-sm font-semibold text-mongodb-evergreen">{event.report.attendees.badgedAttendees}</p>
                </div>
              </div>
            )}
            {event.report.attendees?.totalBadges !== undefined && event.report.attendees.totalBadges > 0 && (
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                  <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                </div>
                <div>
                  <p className="text-xs text-mongodb-slate">Total Badges</p>
                  <p className="text-sm font-semibold text-mongodb-evergreen">{event.report.attendees.totalBadges}</p>
                </div>
              </div>
            )}
          </div>
        )}

        {event.sessions && event.sessions.length > 0 && (
          <div className="mt-4 flex items-center gap-2 text-sm text-mongodb-slate">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
            </svg>
            {event.sessions.length} session{event.sessions.length !== 1 ? 's' : ''}
          </div>
        )}
      </div>

      <DeleteEventModal
        eventId={event._id}
        eventName={event.name}
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
      />
    </>
  );
}
