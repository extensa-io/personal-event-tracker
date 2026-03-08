'use client';

import { useState } from 'react';

type Engagement = 'premium' | 'meaningful' | 'low' | 'registered';

export interface EventAttendeeRow {
  name: string;
  email: string;
  engagement: Engagement;
}

type SortKey = 'name' | 'email' | 'engagement';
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

export function EventAttendeeTable({ attendees }: { attendees: EventAttendeeRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('engagement');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  }

  const sorted = [...attendees].sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'engagement') cmp = ENGAGEMENT_ORDER[a.engagement] - ENGAGEMENT_ORDER[b.engagement];
    else if (sortKey === 'name') cmp = a.name.localeCompare(b.name);
    else cmp = a.email.localeCompare(b.email);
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
        Attendees ({summary})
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
              <th className={thClass('right')} onClick={() => handleSort('engagement')}>
                Engagement<SortIcon active={sortKey === 'engagement'} dir={sortDir} />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {sorted.map((a, i) => {
              const badge = ENGAGEMENT_BADGE[a.engagement];
              return (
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
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${badge.className}`}>
                      {badge.label}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
