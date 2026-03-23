import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getPlanById, getEventsForPlan, getOrCreateReportToken } from '@/lib/plans';
import { PlanAttendeeTable, PlanAttendeeRow } from '@/components/PlanAttendeeTable';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PlanDetailPage({ params }: PageProps) {
  const { id } = await params;
  const plan = await getPlanById(id);
  if (!plan) notFound();

  const [events, reportToken, headersList] = await Promise.all([
    getEventsForPlan(plan),
    getOrCreateReportToken(id),
    headers(),
  ]);
  const host = headersList.get('host') ?? '';
  const proto = headersList.get('x-forwarded-proto') ?? 'https';
  const baseUrl = `${proto}://${host}`;
  const fullReportUrl = `${baseUrl}/api/plans/${id}/report/full?token=${reportToken}`;
  const eventById = new Map(events.map(e => [e._id!.toString(), e]));

  const planAttendees: PlanAttendeeRow[] = (plan.planAttendees || []).map(a => ({
    name: a.name,
    email: a.email,
    events: a.eventIds.map(eid => {
      const ev = eventById.get(eid.toString());
      return { name: ev?.name ?? '?', virtual: ev?.location.virtual ?? false };
    }),
    badges: a.badges,
    score: a.score,
    hybrid: a.hybrid,
  }));

  return (
    <>
      <div className="mb-6">
        <Link
          href="/plans"
          className="inline-flex items-center gap-2 text-sm text-mongodb-slate hover:text-mongodb-forest transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to plans
        </Link>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        {/* Header */}
        <div className="bg-mongodb-evergreen px-8 py-6">
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-3xl font-bold text-white">{plan.name}</h1>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={`/api/plans/${id}/report`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 bg-mongodb-green/20 text-mongodb-mint text-sm font-medium rounded-lg hover:bg-mongodb-green/30 transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
                </svg>
                Export (public)
              </a>
              <a
                href={fullReportUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
                </svg>
                Export with Attendees
              </a>
            </div>
          </div>
        </div>

        <div className="divide-y divide-gray-100">
          {/* Consolidated stats */}
          {planAttendees.length > 0 && (() => {
            const badged      = planAttendees.filter(a => a.badges?.length > 0).length;
            const totalBadges = events.reduce((s, e) => s + (e.report?.attendees?.totalBadges ?? 0), 0);
            const badgesFromAttendees = events.reduce((s, e) => s + (e.report?.attendees?.badgesByAttendees ?? 0), 0);
            const hybrid      = planAttendees.filter(a => a.hybrid).length;
            const inPerson    = planAttendees.filter(a => a.events.some(e => !e.virtual)).length;
            const multiEvent  = planAttendees.filter(a => a.events.length > 1).length;
            const stats = [
              { label: 'Unique attendees',   value: planAttendees.length },
              { label: 'Badged (unique)',     value: badged },
              { label: 'Badges (attendees)', value: badgesFromAttendees },
              { label: 'Badges (links)',      value: totalBadges },
              { label: 'In-person',          value: inPerson },
              { label: 'Hybrid',             value: hybrid },
              { label: 'Multi-event',        value: multiEvent },
            ];
            return (
              <div className="px-8 py-6">
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-3">
                  {stats.map(s => (
                    <div key={s.label} className="bg-mongodb-mint/30 rounded-lg px-4 py-3 text-center">
                      <p className="text-2xl font-bold text-mongodb-evergreen">{s.value}</p>
                      <p className="text-xs text-mongodb-slate mt-0.5">{s.label}</p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Events summary */}
          <div className="py-6">
            <h2 className="px-8 text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-1">Events</h2>
            <div className="divide-y divide-gray-50">
              {events.map(e => (
                <Link
                  key={e._id!.toString()}
                  href={`/events/${e._id!.toString()}`}
                  className="flex items-center justify-between py-3 px-8 hover:bg-mongodb-green/5 transition-colors"
                >
                  <div>
                    <p className="text-sm font-medium text-mongodb-evergreen">{e.name}</p>
                    <p className="text-xs text-mongodb-slate">
                      {e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`}
                      {' · '}{e.period.date}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {(e.report?.attendees?.total ?? e.eventAttendees?.length ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-evergreen">{e.report?.attendees?.total ?? e.eventAttendees?.length}</span> attendees
                      </span>
                    )}
                    {(e.report?.attendees?.badgedAttendees ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-forest">{e.report!.attendees.badgedAttendees}</span> badged
                      </span>
                    )}
                    {(e.report?.attendees?.badgesByAttendees ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-forest">{e.report!.attendees.badgesByAttendees}</span> badges (att.)
                      </span>
                    )}
                    {(e.report?.attendees?.totalBadges ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-forest">{e.report!.attendees.totalBadges}</span> badges (links)
                      </span>
                    )}
                    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${
                      e.status === 'Completed'   ? 'bg-green-100 text-green-700' :
                      e.status === 'In Progress' ? 'bg-amber-100 text-amber-700' :
                                                   'bg-blue-100 text-blue-700'
                    }`}>
                      {e.status}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          {/* Attendee list */}
          <div className="py-6">
            {planAttendees.length === 0 ? (
              <p className="px-8 text-sm text-mongodb-slate">No attendees yet. Import attendees to events in this plan.</p>
            ) : (
              <PlanAttendeeTable attendees={planAttendees} />
            )}
          </div>
        </div>
      </div>
    </>
  );
}
