import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPlanById, getEventsForPlan } from '@/lib/plans';
import { PlanAttendeeTable, PlanAttendeeRow } from '@/components/PlanAttendeeTable';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PlanDetailPage({ params }: PageProps) {
  const { id } = await params;
  const plan = await getPlanById(id);
  if (!plan) notFound();

  const events = await getEventsForPlan(plan);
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
        <div className="bg-mongodb-evergreen px-8 py-6">
          <div className="flex items-start justify-between gap-4 mb-2">
            <h1 className="text-3xl font-bold text-white">{plan.name}</h1>
            <a
              href={`/api/plans/${id}/report`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors shrink-0"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
              </svg>
              Export Report
            </a>
          </div>
          <div className="flex flex-wrap gap-3">
            <span className="inline-flex items-center px-3 py-1 bg-mongodb-forest/20 text-mongodb-mint rounded-full text-sm">
              {events.length} event{events.length !== 1 ? 's' : ''}
            </span>
            {planAttendees.length > 0 && (
              <span className="inline-flex items-center px-3 py-1 bg-mongodb-forest/20 text-mongodb-mint rounded-full text-sm">
                {planAttendees.length} attendee{planAttendees.length !== 1 ? 's' : ''}
              </span>
            )}
            {planAttendees.filter(a => a.hybrid).length > 0 && (
              <span className="inline-flex items-center px-3 py-1 bg-mongodb-forest/20 text-mongodb-mint rounded-full text-sm">
                {planAttendees.filter(a => a.hybrid).length} hybrid
              </span>
            )}
          </div>
        </div>

        <div className="p-8 space-y-6">
          {/* Events summary */}
          <section>
            <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-3">Events</h2>
            <div className="space-y-2">
              {events.map(e => (
                <Link
                  key={e._id!.toString()}
                  href={`/events/${e._id!.toString()}`}
                  className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg hover:bg-mongodb-green/5 transition-colors"
                >
                  <div>
                    <p className="text-sm font-medium text-mongodb-evergreen">{e.name}</p>
                    <p className="text-xs text-mongodb-slate">
                      {e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`}
                      {' · '}{e.period.date}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {(e.eventAttendees?.length ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-evergreen">{e.eventAttendees!.length}</span> attendees
                      </span>
                    )}
                    {(e.badgedUsers?.length ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-forest">{e.badgedUsers!.length}</span> badged
                      </span>
                    )}
                    {(e.report?.attendees?.badges ?? 0) > 0 && (
                      <span className="text-xs text-mongodb-slate">
                        <span className="font-medium text-mongodb-forest">{e.report.attendees.badges}</span> badges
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
          </section>

          {/* Attendee list */}
          <section>
            {planAttendees.length === 0 ? (
              <p className="text-sm text-mongodb-slate">No attendees yet. Import attendees to events in this plan.</p>
            ) : (
              <PlanAttendeeTable attendees={planAttendees} />
            )}
          </section>
        </div>
      </div>
    </>
  );
}
