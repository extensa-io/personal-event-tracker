import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import { getEventById } from '@/lib/events';
import { canEditContent } from '@/lib/client/permissions';
import { getEventAttendees } from '@/server/repositories/attendeeRepository';
import { EventAttendeeTable } from '@/components/EventAttendeeTable';
import { BadgeCard } from '@/components/BadgeCard';
import { SectionHelp } from '@/components/SectionHelp';
import { listAttendeeReviews } from '@/server/repositories/attendeeReviewRepository';
import { ObjectId } from 'mongodb';
import { canonicalAuthorityEnabled, readCanonicalScope, eventsFromCanonicalSnapshot, attendeesFromCanonicalSnapshot } from '@/lib/attendees/authority';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function EventDetailPage({ params }: PageProps) {
  const { id } = await params;
  const snapshot = canonicalAuthorityEnabled() ? await readCanonicalScope({ _id: new ObjectId(id) }) : null;
  const [event, session] = await Promise.all([snapshot ? Promise.resolve(eventsFromCanonicalSnapshot(snapshot)[0] ?? null) : getEventById(id), auth()]);
  const confirmedBadges = snapshot ? new Map(attendeesFromCanonicalSnapshot(snapshot).map(p => [String(p.attendeeId), p.badges])) : null;
  const attendees = snapshot && event ? (event.eventAttendees ?? []).map(row => {
    const person = snapshot.attendees.find(p => String(p._id) === String(row.attendeeId))!;
    return { attendeeId: String(row.attendeeId), name: person.name, email: person.emails?.[0] ?? '', engagement: row.engagement, badges: confirmedBadges?.get(String(row.attendeeId)) ?? [] };
  }).sort((a, b) => b.badges.length - a.badges.length || a.name.localeCompare(b.name)) : event?.eventAttendees?.length
    ? await getEventAttendees(event.eventAttendees, event.badgedUsers, event.badgeEarnerAssignments ?? []) : [];
  const attendedEmails = new Set(attendees.map(a => a.email.toLowerCase()));
  const premiumCount = attendees.filter(a => a.engagement === 'premium').length;
  const meaningfulCount = attendees.filter(a => a.engagement === 'meaningful').length;
  const lowCount = attendees.filter(a => a.engagement === 'low').length;

  if (!event) {
    notFound();
  }

  // Count the same pending duplicate cases that the destination page shows,
  // not retained legacy badge observations or already-decided matches.
  const reviewCount = (await listAttendeeReviews(1, id, 'duplicates')).total;
  const attendeeListSource = event.attendeeListSource ??
    (event.attendeeListImported === true || event.zoomStats ? 'imported' :
      event.attendeeListImported === false ? 'badge-derived' : event.eventAttendees?.length ? 'unknown' : 'no-roster');
  const sourceTag = attendeeListSource === 'imported' ? null : {
    'no-roster': { label: 'No roster', explanation: 'No attendee list exists for this event.' },
    'badge-derived': { label: 'Badges only', explanation: 'Badge earners are not a confirmed attendee roster.' },
    unknown: { label: 'Source unknown', explanation: 'Legacy attendee roster provenance cannot be verified.' },
  }[attendeeListSource];

  return (
    <>
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-mongodb-slate hover:text-mongodb-forest transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to events
        </Link>
      </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {/* Header */}
          <div className="bg-mongodb-evergreen px-4 sm:px-8 py-5 sm:py-6">
            <div className="flex items-start justify-between gap-3 mb-2">
              <h1 className="text-2xl sm:text-3xl font-bold text-white">{event.name}</h1>
              {canEditContent(session?.user?.role) && (
                <Link
                  href={`/events/${id}/edit`}
                  className="inline-flex items-center gap-2 px-3 sm:px-4 py-2 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors shrink-0"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  <span className="hidden sm:inline">Edit Event</span>
                </Link>
              )}
            </div>
            <div className="flex flex-wrap gap-2 sm:gap-4 text-sm">
              <span className="inline-flex items-center px-3 py-1 bg-mongodb-green text-mongodb-evergreen rounded-full font-medium">
                {event.type}
              </span>
              <span className="inline-flex items-center px-3 py-1 bg-mongodb-forest/20 text-mongodb-mint rounded-full">
                {event.period.fiscalYear} {event.period.quarter}
              </span>
              <span className="inline-flex items-center px-3 py-1 bg-white/90 text-mongodb-evergreen rounded-full font-medium">
                {event.status}
              </span>
              {sourceTag && (
                <span className="inline-flex items-center px-3 py-1 bg-white/90 text-mongodb-evergreen rounded-full font-medium" title={sourceTag.explanation}>
                  {sourceTag.label}
                </span>
              )}
              {reviewCount > 0 && (
                <Link href={`/attendees/reviews?eventId=${id}`} prefetch={false}
                  className="inline-flex items-center px-3 py-1 bg-orange-100 text-orange-800 rounded-full font-medium">
                  Duplicate review
                </Link>
              )}
            </div>
          </div>

          {/* Content */}
          <div className="p-4 sm:p-8 space-y-6 sm:space-y-8">
            {/* Event Details */}
            <section>
              <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-3">Event Details</h2>
              <div className="grid sm:grid-cols-2 gap-6">
                <div className="space-y-2" aria-label="Schedule and access">
                  <div>
                    <span className="text-mongodb-slate">Date:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.period.date}</span>
                    {event.zoomStats?.effectiveWindow && <p className="mt-1">
                      <span className="text-mongodb-slate">Window:</span>
                      <span className="ml-2 text-mongodb-evergreen">{event.zoomStats.effectiveWindow.start} – {event.zoomStats.effectiveWindow.end}</span>
                    </p>}
                  </div>
                  <div>
                    <span className="text-mongodb-slate">Language:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.language}</span>
                  </div>
                  <div>
                    <span className="text-mongodb-slate">Landing Page:</span>
                    {event.landingPage ? <a href={event.landingPage} target="_blank" rel="noopener noreferrer" className="ml-2 text-mongodb-forest hover:text-mongodb-green transition-colors underline">View Page</a>
                      : <span className="ml-2 text-mongodb-slate">Not provided</span>}
                  </div>
                </div>
                <div className="space-y-2" aria-label="Format and location">
                  <div>
                    <span className="text-mongodb-slate">Format:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.location.virtual ? 'Virtual' : 'In person'}</span>
                  </div>
                  <div>
                    <span className="text-mongodb-slate">Location:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.location.virtual ? 'Online' : [event.location.city, event.location.country].filter(Boolean).join(', ')}</span>
                  </div>
                  <div>
                    <span className="text-mongodb-slate">Region:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.location.region}</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Attendees */}
            {attendees.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide">Attendees</h2>
                    <SectionHelp label="Attendee metric explanations">
                        {event.zoomStats && <>
                          <p><strong>Zoom attendees</strong> — unique roster people; reconnects combined. {event.zoomStats.totalParticipants} connection records in the export.</p>
                          <p><strong>Engaged attendees</strong> — Premium + Meaningful: attended ≥50% or earned a badge. Badge earners count as Premium even with shorter Zoom attendance.</p>
                        </>}
                        {event.zoomStats ? (<>
                          <p className="mb-1"><span className="font-semibold text-mongodb-green">Premium</span> — {event.zoomStats.windowSource === 'duration-only' ? 'reported attendance ≥66% of the meeting, or earned a badge. Repeated emails use the longest duration; values are capped at the meeting duration.' : 'attended ≥66% of the session, or ≥50% and stayed until the end, or earned a badge.'}</p>
                          <p className="mb-1"><span className="font-semibold text-yellow-300">Meaningful</span> — attended ≥50% of the session, but did not meet the Premium rule.</p>
                          <p className="mb-1"><span className="font-semibold text-gray-300">Low</span> — attended less than half the session and earned no badge.</p>
                          <p>Engaged attendees = Premium + Meaningful. Badge earners count as Premium even if their Zoom attendance was shorter.</p>
                        </>) : (<>
                          <p className="mb-1"><span className="font-semibold text-mongodb-green">Premium</span> — checked in and earned at least one badge.</p>
                          <p><span className="font-semibold text-yellow-300">Meaningful</span> — checked in, but no badge earned.</p>
                        </>)}
                    </SectionHelp>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4 mb-4">
                  <div className={`bg-mongodb-mint/30 rounded-lg p-4 ${event.zoomStats ? 'order-2' : ''}`}>
                    <div className="flex items-center gap-2 mb-2">
                      <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" />
                      </svg>
                      <span className="text-xs font-medium text-mongodb-slate uppercase">{event.zoomStats ? 'Zoom attendees' : 'Total'}</span>
                    </div>
                    <p className="text-2xl font-bold text-mongodb-evergreen">
                      {attendees.length}
                    </p>
                  </div>
                  {event.zoomStats && (
                    <div className="bg-mongodb-green/20 rounded-lg p-4 order-1">
                      <div className="flex items-center gap-2 mb-2">
                        <svg aria-hidden="true" className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-xs font-medium text-mongodb-slate uppercase">Engaged attendees</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{premiumCount + meaningfulCount}</p>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-3 sm:gap-4">
                    <div className="bg-mongodb-green/20 rounded-lg p-2 sm:p-4 min-w-0">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                        </svg>
                        <span className="text-[10px] sm:text-xs font-medium text-mongodb-slate uppercase">Premium</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{premiumCount}</p>
                    </div>
                    <div className="bg-mongodb-mint/30 rounded-lg p-2 sm:p-4 min-w-0">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-[10px] sm:text-xs font-medium text-mongodb-slate uppercase">Meaningful</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{meaningfulCount}</p>
                    </div>
                    <div className="bg-mongodb-mint/30 rounded-lg p-2 sm:p-4 min-w-0">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" />
                        </svg>
                        <span className="text-[10px] sm:text-xs font-medium text-mongodb-slate uppercase">Low</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{lowCount}</p>
                    </div>
                </div>
                <div className="mt-6"><EventAttendeeTable attendees={attendees} /></div>
              </section>
            )}

            {/* Report Section */}
            {event.report && (
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide">Report</h2>
                  <SectionHelp label="Report metric explanations">
                    <p><strong>NPS</strong> — Net Promoter Score, measuring willingness to recommend the event.</p>
                    <p><strong>CSAT</strong> — percentage of respondents satisfied with the event.</p>
                    <p><strong>Better Equipped</strong> — percentage of respondents who feel better equipped after the event.</p>
                    <p><strong>Total Badges</strong> — non-staff badges earned using event links, including earners not confirmed on the roster and post-event earnings.</p>
                    <p><strong>Badged Attendees</strong> — confirmed attendees who earned at least one badge.</p>
                    <p><strong>Badges by Attendees</strong> — distinct badges attributed to confirmed attendees.</p>
                  </SectionHelp>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                  {typeof event.report.nps === 'number' && (
                    <div className="bg-mongodb-mint/30 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                        </svg>
                        <span className="text-xs font-medium text-mongodb-slate uppercase">NPS</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.nps}</p>
                    </div>
                  )}
                  {typeof event.report.csat === 'number' && (
                    <div className="bg-mongodb-mint/30 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-xs font-medium text-mongodb-slate uppercase">CSAT</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.csat}%</p>
                    </div>
                  )}
                  {typeof event.report.betterEquipped === 'number' && (
                    <div className="bg-mongodb-mint/30 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path d="M10.394 2.08a1 1 0 00-.788 0l-7 3a1 1 0 000 1.84L5.25 8.051a.999.999 0 01.356-.257l4-1.714a1 1 0 11.788 1.838L7.667 9.088l1.94.831a1 1 0 00.787 0l7-3a1 1 0 000-1.838l-7-3zM3.31 9.397L5 10.12v4.102a8.969 8.969 0 00-1.05-.174 1 1 0 01-.89-.89 11.115 11.115 0 01.25-3.762zM9.3 16.573A9.026 9.026 0 007 14.935v-3.957l1.818.78a3 3 0 002.364 0l5.508-2.361a11.026 11.026 0 01.25 3.762 1 1 0 01-.89.89 8.968 8.968 0 00-5.35 2.524 1 1 0 01-1.4 0zM6 18a1 1 0 001-1v-2.065a8.935 8.935 0 00-2-.712V17a1 1 0 001 1z"/>
                        </svg>
                        <span className="text-xs font-medium text-mongodb-slate uppercase">Better Equipped</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.betterEquipped}%</p>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                  {event.report.attendees?.totalBadges !== undefined && (
                    <div className="bg-mongodb-mint/30 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-xs font-medium text-mongodb-slate uppercase">Total Badges</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.attendees.totalBadges}</p>
                    </div>
                  )}

                    {(event.report.attendees!.badgedAttendees ?? 0) > 0 && (
                      <div className="bg-mongodb-mint/30 rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                          <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                            <path d="M13 6a3 3 0 11-6 0 3 3 0 016 0zM18 8a2 2 0 11-4 0 2 2 0 014 0zM14 15a4 4 0 00-8 0v1h8v-1zM6 8a2 2 0 11-4 0 2 2 0 014 0zM16 18v-1a5.972 5.972 0 00-.75-2.906A3.005 3.005 0 0119 15v1h-3zM4.75 12.094A5.973 5.973 0 004 15v1H1v-1a3 3 0 013.75-2.906z" />
                          </svg>
                          <span className="text-xs font-medium text-mongodb-slate uppercase">Badged Attendees</span>
                        </div>
                        <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.attendees!.badgedAttendees}</p>
                      </div>
                    )}
                    {(event.report.attendees!.badgesByAttendees ?? 0) > 0 && (
                      <div className="bg-mongodb-mint/30 rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                          <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                          </svg>
                          <span className="text-xs font-medium text-mongodb-slate uppercase">Badges by Attendees</span>
                        </div>
                        <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.attendees!.badgesByAttendees}</p>
                      </div>
                    )}
                </div>

                {reviewCount > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 rounded border border-yellow-200 bg-yellow-50 px-3 py-2 text-sm text-yellow-900">
                    <span>Possible duplicates to review: {reviewCount}</span>
                    <Link href={`/attendees/reviews?eventId=${id}`} className="font-medium underline">Review</Link>
                    <SectionHelp label="Duplicate review explanation">
                      <p>Compare the profiles and merge those belonging to the same person, or mark the review item as not a duplicate.</p>
                    </SectionHelp>
                  </div>
                )}

                {event.report.reviews && event.report.reviews.length > 0 && (
                  <div className="mt-6">
                    <h3 className="text-base font-semibold text-mongodb-evergreen mb-4">Reviews</h3>
                    <div className="space-y-4">
                      {event.report.reviews.map((review, index) => (
                        <div key={index} className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                          <div className="flex items-start gap-4">
                            <div className="flex-shrink-0 w-10 h-10 bg-mongodb-green/20 rounded-full flex items-center justify-center">
                              <span className="text-mongodb-forest font-semibold">
                                {review.attendee.name.charAt(0)}
                              </span>
                            </div>
                            <div className="flex-1">
                              <div className="flex items-baseline gap-2 mb-1">
                                <span className="font-medium text-mongodb-evergreen">{review.attendee.name}</span>
                                {review.attendee.email && (
                                  <a
                                    href={`mailto:${review.attendee.email}`}
                                    className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors"
                                  >
                                    {review.attendee.email}
                                  </a>
                                )}
                              </div>
                              {review.attendee.company && (
                                <p className="text-sm text-mongodb-slate mb-2">{review.attendee.company}</p>
                              )}
                              <p className="text-mongodb-evergreen">{review.text}</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Files Section */}
            {event.files && event.files.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Files</h2>
                <div className="grid md:grid-cols-2 gap-3">
                  {event.files.map((file, index) => (
                    <a
                      key={index}
                      href={file.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 p-4 bg-gray-50 hover:bg-mongodb-mint/20 rounded-lg border border-gray-200 hover:border-mongodb-green transition-all group"
                    >
                      <svg className="w-5 h-5 text-mongodb-slate group-hover:text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                      <span className="text-mongodb-evergreen group-hover:text-mongodb-forest font-medium">{file.name}</span>
                      <svg className="w-4 h-4 ml-auto text-mongodb-slate group-hover:text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                      </svg>
                    </a>
                  ))}
                </div>
              </section>
            )}

            {/* Sessions Section */}
            {event.sessions && event.sessions.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">
                  Sessions ({event.sessions.length})
                </h2>
                <div className="space-y-4">
                  {event.sessions.map((session, index) => (
                    <div key={session._id?.toString() || index} className="bg-gray-50 rounded-lg p-4 sm:p-6 border border-gray-200">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4 mb-4">
                        <div className="flex-1">
                          <h3 className="text-base sm:text-lg font-semibold text-mongodb-evergreen mb-2">
                            {session.presentation.name}
                          </h3>
                          {session.handsOn === true && <span className="inline-block mb-2 rounded-full bg-mongodb-mint px-3 py-1 text-xs font-medium text-mongodb-forest">Hands-on</span>}
                          <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-sm text-mongodb-slate">
                            <div className="flex items-center gap-2">
                              <svg className="w-4 h-4 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                                <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                              </svg>
                              <span>{session.presenter.name}</span>
                            </div>
                            <span className="px-2 py-0.5 bg-mongodb-mint text-mongodb-forest rounded text-xs font-medium">
                              {session.presenter.role}
                            </span>
                          </div>
                        </div>
                        {session.link && (
                          <a
                            href={session.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 px-4 py-2 bg-mongodb-green hover:bg-mongodb-green/90 text-mongodb-evergreen rounded-lg transition-colors text-sm font-medium self-start"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                            </svg>
                            View Session
                          </a>
                        )}
                      </div>

                      {session.badges && session.badges.length > 0 && (
                        <div className="mt-4 pt-4 border-t border-gray-300">
                          <h4 className="text-sm font-semibold text-mongodb-slate mb-3">Badges Earned</h4>
                          <div className="space-y-3">
                            {session.badges.map((badge, badgeIndex) => {
                              const earners = (event.badgedUsers ?? [])
                                .filter(u => u.badges.includes(badge.name))
                                .map(u => ({ name: u.name, emails: u.emails }));
                              return (
                                <BadgeCard
                                  key={badgeIndex}
                                  name={badge.name}
                                  link={badge.link}
                                  totalEarned={badge.totalEarned}
                                  earners={earners}
                                  attendedEmails={attendedEmails}
                                />
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
    </>
  );
}
