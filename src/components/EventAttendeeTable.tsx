'use client';

import { useState } from 'react';

type Engagement = 'premium' | 'meaningful' | 'low' | 'registered';

export interface EventAttendeeRow {
  name: string;
  email: string;
  engagement: Engagement;
  badges: string[];
}

type SortKey = 'name' | 'email' | 'engagement' | 'badges';
type SortDir = 'asc' | 'desc';

const ENGAGEMENT_ORDER: Record<Engagement, number> = { premium: 0, meaningful: 1, low: 2, registered: 3 };

const ENGAGEMENT_BADGE: Record<Engagement, { label: string; className: string }> = {
  premium:    { label: 'Premium',    className: 'bg-mongodb-green text-mongodb-evergreen' },
  meaningful: { label: 'Meaningful', className: 'bg-yellow-100 text-yellow-800' },
  low:        { label: 'Low',        className: 'bg-gray-100 text-gray-500' },
  registered: { label: 'No-show',   className: 'bg-gray-50 text-gray-400' },
};

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <span className="ml-1 text-gray-300">↕</span>;
  return <span className="ml-1 text-mongodb-forest">{dir === 'asc' ? '↑' : '↓'}</span>;
}

function BadgeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 20 20">
      <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
    </svg>
  );
}

function ExpandedBadgeDetail({ attendee }: { attendee: EventAttendeeRow }) {
  return (
    <div className="px-8 py-4 bg-mongodb-mint/10 border-t border-mongodb-green/20">
      <h4 className="text-xs font-semibold text-mongodb-slate uppercase tracking-wider mb-3 flex items-center gap-1.5">
        <BadgeIcon className="w-3.5 h-3.5 text-mongodb-forest" />
        Badges ({attendee.badges.length})
      </h4>
      {attendee.badges.length > 0 ? (
        <ul className="space-y-1.5">
          {attendee.badges.map((b, i) => (
            <li key={i} className="flex items-center gap-2 text-sm text-mongodb-evergreen">
              <BadgeIcon className="w-3.5 h-3.5 text-mongodb-forest shrink-0" />
              {b}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-400">No badges earned</p>
      )}
    </div>
  );
}

export function EventAttendeeTable({ attendees }: { attendees: EventAttendeeRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('badges');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir(key === 'badges' || key === 'engagement' ? 'desc' : 'asc'); }
  }

  function toggleExpand(key: string) {
    setExpandedKey(prev => prev === key ? null : key);
  }

  const sorted = [...attendees].sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'badges')     cmp = a.badges.length - b.badges.length;
    else if (sortKey === 'engagement') cmp = ENGAGEMENT_ORDER[a.engagement] - ENGAGEMENT_ORDER[b.engagement];
    else if (sortKey === 'name')  cmp = a.name.localeCompare(b.name);
    else                          cmp = a.email.localeCompare(b.email);
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const counts = {
    premium:    attendees.filter(a => a.engagement === 'premium').length,
    meaningful: attendees.filter(a => a.engagement === 'meaningful').length,
    low:        attendees.filter(a => a.engagement === 'low').length,
    registered: attendees.filter(a => a.engagement === 'registered').length,
  };
  const summary = [
    counts.premium    && `${counts.premium} premium`,
    counts.meaningful && `${counts.meaningful} meaningful`,
    counts.low        && `${counts.low} low`,
    counts.registered && `${counts.registered} no-show`,
  ].filter(Boolean).join(', ');

  function thClass(align: 'left' | 'right' = 'left') {
    return `px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider cursor-pointer select-none hover:text-mongodb-forest text-${align}`;
  }

  return (
    <details className="group">
      <summary className="flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">
        <svg className="w-4 h-4 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        Attendees
      </summary>
      <div className="overflow-hidden rounded-lg border border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th className="text-right px-3 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider w-8">#</th>
              <th className={thClass()} onClick={() => handleSort('name')}>
                Name<SortIcon active={sortKey === 'name'} dir={sortDir} />
              </th>
              <th className={thClass()} onClick={() => handleSort('email')}>
                Email<SortIcon active={sortKey === 'email'} dir={sortDir} />
              </th>
              <th className={thClass('right')} onClick={() => handleSort('badges')}>
                Badges<SortIcon active={sortKey === 'badges'} dir={sortDir} />
              </th>
              <th className={thClass('right')} onClick={() => handleSort('engagement')}>
                <span className="inline-flex items-center gap-1 justify-end">
                  Engagement
                  <span
                    className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-gray-300 text-gray-600 text-[9px] font-bold cursor-default leading-none"
                    title="Premium: attended ≥66% of the session, or ≥50% and stayed until the end. Meaningful: attended ≥50% of the session. Low: attended less than half."
                    onClick={e => e.stopPropagation()}
                  >?</span>
                  <SortIcon active={sortKey === 'engagement'} dir={sortDir} />
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {sorted.map((a, i) => {
              const badge = ENGAGEMENT_BADGE[a.engagement];
              const key = a.email || a.name;
              const isExpanded = expandedKey === key;
              return (
                <>
                  <tr
                    key={key}
                    onClick={() => toggleExpand(key)}
                    className={`cursor-pointer transition-colors ${isExpanded ? 'bg-mongodb-mint/10' : 'hover:bg-gray-50'}`}
                  >
                    <td className="px-3 py-2.5 text-right text-xs text-gray-400 tabular-nums">{i + 1}</td>
                    <td className="px-4 py-2.5 text-mongodb-evergreen font-medium">
                      <span className="inline-flex items-center gap-1">
                        <svg className={`w-3 h-3 transition-transform text-mongodb-slate shrink-0 ${isExpanded ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                        {a.name}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      {a.email
                        ? <a href={`mailto:${a.email}`} onClick={e => e.stopPropagation()} className="text-mongodb-forest hover:text-mongodb-green transition-colors">{a.email}</a>
                        : <span className="text-gray-400">—</span>
                      }
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {a.badges.length > 0
                        ? <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-mongodb-green/20 text-mongodb-forest text-xs font-bold tabular-nums">{a.badges.length}</span>
                        : <span className="text-gray-400">—</span>
                      }
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${badge.className}`}>
                        {badge.label}
                      </span>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr key={`${key}-detail`}>
                      <td colSpan={5} className="p-0">
                        <ExpandedBadgeDetail attendee={a} />
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
