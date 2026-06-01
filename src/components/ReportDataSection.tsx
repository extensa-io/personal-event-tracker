import { ScopedEvent, ScopeStats } from '@/lib/report-scope';

interface ReportDataSectionProps {
  events: ScopedEvent[];
  stats: ScopeStats;
}

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    Completed: 'bg-green-100 text-green-700',
    'In Progress': 'bg-amber-100 text-amber-700',
    Planned: 'bg-blue-100 text-blue-700',
  };
  const cls = colors[status] ?? 'bg-gray-100 text-gray-700';
  return <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${cls}`}>{status}</span>;
}

export function ReportDataSection({ events, stats }: ReportDataSectionProps) {
  const tiles: { label: string; value: number | string }[] = [
    { label: 'Events',           value: stats.eventCount },
    { label: 'Sessions',         value: stats.sessionCount },
    { label: 'Unique attendees', value: stats.uniqueAttendees },
    { label: 'Badged (unique)',  value: stats.badgedUnique },
    { label: 'Total badges',     value: stats.totalBadges },
    { label: 'In-person',        value: stats.inPerson },
    { label: 'Hybrid',           value: stats.hybrid },
    { label: 'Multi-event',      value: stats.multiEvent },
  ];
  if (stats.npsAvg !== null) tiles.push({ label: 'NPS', value: stats.npsAvg });
  if (stats.csatAvg !== null) tiles.push({ label: 'CSAT', value: stats.csatAvg });
  if (stats.betterEquippedAvg !== null) tiles.push({ label: 'Better equipped', value: stats.betterEquippedAvg });

  return (
    <section className="mt-16 pt-10 border-t border-gray-200 not-prose">
      <h2 className="text-2xl font-bold text-mongodb-evergreen mb-6">Data</h2>

      {/* Stats tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-10">
        {tiles.map(t => (
          <div key={t.label} className="bg-mongodb-mint rounded-lg p-4">
            <p className="text-2xl font-bold text-mongodb-forest tabular-nums">{t.value}</p>
            <p className="text-xs text-mongodb-slate uppercase tracking-wider mt-1">{t.label}</p>
          </div>
        ))}
      </div>

      {/* Events table */}
      <h3 className="text-xs font-semibold text-mongodb-slate uppercase tracking-wider mb-3">Events</h3>
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-mongodb-mist border-b border-gray-200">
            <tr>
              <th className="text-left px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Name</th>
              <th className="text-left px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Date</th>
              <th className="text-left px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Location</th>
              <th className="text-right px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Sessions</th>
              <th className="text-right px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Attendees</th>
              <th className="text-right px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Badged</th>
              <th className="text-right px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Badges</th>
              <th className="text-left px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Status</th>
            </tr>
          </thead>
          <tbody>
            {events.map(e => {
              const att = e.report?.attendees;
              return (
                <tr key={e._id!.toString()} className="border-b border-gray-100 last:border-0 hover:bg-mongodb-mist/40">
                  <td className="px-3 py-2 text-gray-700">{e.name}</td>
                  <td className="px-3 py-2 text-gray-600">{e.period.date}</td>
                  <td className="px-3 py-2 text-gray-600">{e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{e.sessionCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{att?.total ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{att?.badgedAttendees || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{att?.totalBadges || '—'}</td>
                  <td className="px-3 py-2"><StatusBadge status={e.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
