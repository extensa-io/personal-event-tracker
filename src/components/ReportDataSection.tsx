import { Fragment } from 'react';
import { ScopeStats, BadgeStats, EventQuote, quoteAttribution } from '@/lib/report-scope';

interface ReportDataSectionProps {
  badges: BadgeStats[];
  stats: ScopeStats;
  quotes?: EventQuote[];
}

export function ReportDataSection({ badges, stats, quotes = [] }: ReportDataSectionProps) {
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

      {/* Badges table */}
      {badges.length > 0 && (
        <>
          <h3 className="text-xs font-semibold text-mongodb-slate uppercase tracking-wider mb-3">Badges</h3>
          <div className="border border-gray-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-mongodb-mist border-b border-gray-200">
                <tr>
                  <th className="text-left px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Badge</th>
                  <th className="text-right px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Total earned</th>
                  <th className="text-right px-3 py-2 text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Badged attendees</th>
                </tr>
              </thead>
              <tbody>
                {badges.map((b, index) => (
                  <Fragment key={`${b.name}:${index}`}>
                    <tr className="border-b border-gray-100 hover:bg-mongodb-mist/40">
                      <td className="px-3 py-2 font-medium text-mongodb-evergreen">{b.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-mongodb-evergreen">{b.totalEarned}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-mongodb-evergreen">{b.badgedAttendees}</td>
                    </tr>
                    {b.byEvent.map(ev => (
                      <tr key={`${b.name}:${ev.eventId}`} className="border-b border-gray-100 hover:bg-mongodb-mist/40">
                        <td className="pl-8 pr-3 py-1.5 text-xs text-mongodb-slate">
                          {ev.eventName} <span className="text-gray-400">· {ev.date}</span>
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-xs text-mongodb-slate">{ev.totalEarned || '—'}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-xs text-mongodb-slate">{ev.badgedAttendees || '—'}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-mongodb-slate mt-2">
            Indented rows show the events where each badge was earned. Badged-attendee totals
            count each person once per badge across the scope, so a badge row can be lower than
            the sum of its events.
          </p>
        </>
      )}

      {/* Insights and reviews, verbatim */}
      {quotes.length > 0 && (
        <div className="mt-10">
          <h3 className="text-xs font-semibold text-mongodb-slate uppercase tracking-wider mb-3">
            Insights and reviews ({quotes.length})
          </h3>
          <div className="space-y-3">
            {quotes.map((q, i) => {
              const attribution = quoteAttribution(q);
              return (
                <blockquote
                  key={`${q.eventName}:${q.kind}:${i}`}
                  className="border-l-4 border-mongodb-green/60 bg-mongodb-mint/50 rounded-r-lg py-3 px-5"
                >
                  <p className="text-sm text-mongodb-forest leading-relaxed whitespace-pre-line">{q.text}</p>
                  <p className="text-xs text-mongodb-slate mt-2">
                    {attribution && <span className="font-medium">{attribution}</span>}
                    {attribution && ' · '}
                    {q.eventName} <span className="text-gray-400">· {q.date}</span>
                  </p>
                </blockquote>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
