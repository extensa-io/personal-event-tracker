import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import { getEventById } from '@/lib/events';
import { canEditContent } from '@/lib/client/permissions';
import { getEventAttendees } from '@/server/repositories/attendeeRepository';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function EventDetailPage({ params }: PageProps) {
  const { id } = await params;
  const [event, session] = await Promise.all([getEventById(id), auth()]);
  const attendees = event?.eventAttendees?.length
    ? await getEventAttendees(event.eventAttendees)
    : [];

  if (!event) {
    notFound();
  }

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
          <div className="bg-mongodb-evergreen px-8 py-6">
            <div className="flex items-start justify-between gap-4 mb-2">
              <h1 className="text-3xl font-bold text-white">{event.name}</h1>
              {canEditContent(session?.user?.role) && (
                <Link
                  href={`/events/${id}/edit`}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors shrink-0"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  Edit Event
                </Link>
              )}
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <span className="inline-flex items-center px-3 py-1 bg-mongodb-green text-mongodb-evergreen rounded-full font-medium">
                {event.type}
              </span>
              <span className="inline-flex items-center px-3 py-1 bg-mongodb-forest/20 text-mongodb-mint rounded-full">
                {event.period.fiscalYear} {event.period.quarter}
              </span>
              <span className="inline-flex items-center px-3 py-1 bg-white/90 text-mongodb-evergreen rounded-full font-medium">
                {event.status}
              </span>
            </div>
          </div>

          {/* Content */}
          <div className="p-8 space-y-8">
            {/* Location & Date Section */}
            <section className="grid md:grid-cols-2 gap-6">
              <div>
                <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-3">Location</h2>
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-mongodb-evergreen font-medium">Virtual:</span>
                    <span className={`px-2 py-0.5 text-xs rounded ${event.location.virtual ? 'bg-mongodb-green text-mongodb-evergreen' : 'bg-gray-200 text-gray-600'}`}>
                      {event.location.virtual ? 'Yes' : 'No'}
                    </span>
                  </div>
                  {!event.location.virtual && (
                    <>
                      <div>
                        <span className="text-mongodb-slate">City:</span>
                        <span className="ml-2 text-mongodb-evergreen">{event.location.city}</span>
                      </div>
                      <div>
                        <span className="text-mongodb-slate">Country:</span>
                        <span className="ml-2 text-mongodb-evergreen">{event.location.country}</span>
                      </div>
                    </>
                  )}
                  <div>
                    <span className="text-mongodb-slate">Region:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.location.region}</span>
                  </div>
                </div>
              </div>

              <div>
                <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-3">Event Details</h2>
                <div className="space-y-2">
                  <div>
                    <span className="text-mongodb-slate">Date:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.period.date}</span>
                  </div>
                  <div>
                    <span className="text-mongodb-slate">Language:</span>
                    <span className="ml-2 text-mongodb-evergreen">{event.language}</span>
                  </div>
                  {event.landingPage && (
                    <div>
                      <span className="text-mongodb-slate">Landing Page:</span>
                      <a
                        href={event.landingPage}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 text-mongodb-forest hover:text-mongodb-green transition-colors underline"
                      >
                        View Page
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Report Section */}
            {event.report && (
              <section>
                <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Report</h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                  {event.report.nps !== undefined && (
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
                  {event.report.csat !== undefined && (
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
                  {event.report.betterEquipped !== undefined && (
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
                  {event.report.attendees?.badges !== undefined && (
                    <div className="bg-mongodb-mint/30 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <svg className="w-5 h-5 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-xs font-medium text-mongodb-slate uppercase">Badges</span>
                      </div>
                      <p className="text-2xl font-bold text-mongodb-evergreen">{event.report.attendees.badges}</p>
                    </div>
                  )}
                </div>

                {event.report.attendees && (
                  <div className="flex gap-6 mb-6">
                    {event.report.attendees.total !== undefined && (
                      <div>
                        <span className="text-sm text-mongodb-slate">Total Attendees:</span>
                        <span className="ml-2 text-lg font-semibold text-mongodb-evergreen">{event.report.attendees.total}</span>
                      </div>
                    )}
                    {event.report.attendees.badged !== undefined && (
                      <div>
                        <span className="text-sm text-mongodb-slate">Badged Attendees:</span>
                        <span className="ml-2 text-lg font-semibold text-mongodb-evergreen">{event.report.attendees.badged}</span>
                      </div>
                    )}
                    {event.report.attendees.badges !== undefined && (
                      <div>
                        <span className="text-sm text-mongodb-slate">Total Badges Earned:</span>
                        <span className="ml-2 text-lg font-semibold text-mongodb-evergreen">{event.report.attendees.badges}</span>
                      </div>
                    )}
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

            {/* Attendees Section */}
            {attendees.length > 0 && (() => {
              const counts = {
                premium: attendees.filter(a => a.engagement === 'premium').length,
                meaningful: attendees.filter(a => a.engagement === 'meaningful').length,
                low: attendees.filter(a => a.engagement === 'low').length,
                registered: attendees.filter(a => a.engagement === 'registered').length,
              };
              const summary = [
                counts.premium && `${counts.premium} premium`,
                counts.meaningful && `${counts.meaningful} meaningful`,
                counts.low && `${counts.low} low`,
                counts.registered && `${counts.registered} no-show`,
              ].filter(Boolean).join(', ');
              return (
                <section>
                  <details className="group">
                    <summary className="flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">
                      <svg className="w-4 h-4 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                      Attendees ({summary})
                    </summary>
                    <div className="overflow-hidden rounded-lg border border-gray-200">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-gray-50 border-b border-gray-200">
                            <th className="text-right px-3 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider w-8">#</th>
                            <th className="text-left px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Name</th>
                            <th className="text-left px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Email</th>
                            <th className="text-right px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Engagement</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {attendees.map((a, i) => (
                            <tr key={i} className="hover:bg-gray-50 transition-colors">
                              <td className="px-3 py-2.5 text-right text-xs text-gray-400 tabular-nums">{i + 1}</td>
                              <td className="px-4 py-2.5 text-mongodb-evergreen font-medium">{a.name}</td>
                              <td className="px-4 py-2.5">
                                {a.email
                                  ? <a href={`mailto:${a.email}`} className="text-mongodb-forest hover:text-mongodb-green transition-colors">{a.email}</a>
                                  : <span className="text-gray-400">—</span>
                                }
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {a.engagement === 'premium' && <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-mongodb-green text-mongodb-evergreen">Premium</span>}
                                {a.engagement === 'meaningful' && <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800">Meaningful</span>}
                                {a.engagement === 'low' && <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500">Low</span>}
                                {a.engagement === 'registered' && <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-gray-50 text-gray-400">No-show</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                </section>
              );
            })()}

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
                    <div key={session._id?.toString() || index} className="bg-gray-50 rounded-lg p-6 border border-gray-200">
                      <div className="flex items-start justify-between gap-4 mb-4">
                        <div className="flex-1">
                          <h3 className="text-lg font-semibold text-mongodb-evergreen mb-2">
                            {session.presentation.name}
                          </h3>
                          <div className="flex items-center gap-4 text-sm text-mongodb-slate">
                            <div className="flex items-center gap-2">
                              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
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
                            className="flex items-center gap-2 px-4 py-2 bg-mongodb-green hover:bg-mongodb-green/90 text-mongodb-evergreen rounded-lg transition-colors text-sm font-medium"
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
                            {session.badges.map((badge, badgeIndex) => (
                              <div key={badgeIndex} className="bg-white rounded-lg border border-gray-200 overflow-hidden">
                                <a
                                  href={badge.link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center justify-between p-3 hover:bg-mongodb-mint/10 transition-all group"
                                >
                                  <div className="flex items-center gap-2 flex-1 min-w-0">
                                    <svg className="w-5 h-5 text-mongodb-forest shrink-0" fill="currentColor" viewBox="0 0 20 20">
                                      <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                                    </svg>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-sm font-medium text-mongodb-evergreen group-hover:text-mongodb-forest">
                                        {badge.name}
                                      </p>
                                      <p className="text-xs text-mongodb-slate">{badge.totalEarned} earned</p>
                                    </div>
                                  </div>
                                  <svg className="w-4 h-4 text-mongodb-slate group-hover:text-mongodb-forest shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                  </svg>
                                </a>
                                {badge.link && (
                                  <div className="px-3 pb-2 pt-0 border-t border-gray-100">
                                    <a
                                      href={badge.link}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-xs text-mongodb-forest hover:text-mongodb-green hover:underline break-all"
                                      title={badge.link}
                                    >
                                      {badge.link}
                                    </a>
                                  </div>
                                )}
                              </div>
                            ))}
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
