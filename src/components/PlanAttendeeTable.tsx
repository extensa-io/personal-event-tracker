'use client';

import { useState } from 'react';

export interface PlanAttendeeRow {
  name: string;
  email: string;
  eventNames: string[];
  badges: string[];
  score: number;
  hybrid: boolean;
}

type SortKey = 'name' | 'email' | 'score' | 'events' | 'badges';
type SortDir = 'asc' | 'desc';

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <span className="ml-1 text-gray-300">↕</span>;
  return <span className="ml-1 text-mongodb-forest">{dir === 'asc' ? '↑' : '↓'}</span>;
}

function HybridIcon() {
  return (
    <span
      title="Attended both virtual and in-person events"
      className="inline-flex items-center gap-0.5 text-mongodb-forest ml-1.5 shrink-0"
    >
      {/* Monitor (virtual) */}
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
      {/* Location pin (in-person) */}
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    </span>
  );
}

export function PlanAttendeeTable({ attendees }: { attendees: PlanAttendeeRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else {
      setSortKey(key);
      setSortDir(key === 'score' ? 'desc' : 'asc');
    }
  }

  const sorted = [...attendees].sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'name')   cmp = a.name.localeCompare(b.name);
    else if (sortKey === 'email')  cmp = a.email.localeCompare(b.email);
    else if (sortKey === 'score')  cmp = a.score - b.score;
    else if (sortKey === 'events') cmp = a.eventNames.length - b.eventNames.length;
    else if (sortKey === 'badges') cmp = a.badges.length - b.badges.length;
    return sortDir === 'asc' ? cmp : -cmp;
  });

  function thClass(align: 'left' | 'right' = 'left') {
    return `px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider cursor-pointer select-none hover:text-mongodb-forest text-${align}`;
  }

  return (
    <details className="group" open>
      <summary className="flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">
        <svg className="w-4 h-4 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        Attendees ({attendees.length})
      </summary>
      <div className="overflow-x-auto rounded-lg border border-gray-200">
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
              <th className={thClass()} onClick={() => handleSort('events')}>
                Events<SortIcon active={sortKey === 'events'} dir={sortDir} />
              </th>
              <th className={thClass()} onClick={() => handleSort('badges')}>
                Badges<SortIcon active={sortKey === 'badges'} dir={sortDir} />
              </th>
              <th className={thClass('right')} onClick={() => handleSort('score')}>
                Score<SortIcon active={sortKey === 'score'} dir={sortDir} />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {sorted.map((a, i) => (
              <tr key={i} className="hover:bg-gray-50 transition-colors">
                <td className="px-3 py-2.5 text-right text-xs text-gray-400 tabular-nums">{i + 1}</td>
                <td className="px-4 py-2.5 text-mongodb-evergreen font-medium">
                  <span className="inline-flex items-center">
                    {a.name}
                    {a.hybrid && <HybridIcon />}
                  </span>
                </td>
                <td className="px-4 py-2.5">
                  {a.email
                    ? <a href={`mailto:${a.email}`} className="text-mongodb-forest hover:text-mongodb-green transition-colors">{a.email}</a>
                    : <span className="text-gray-400">—</span>
                  }
                </td>
                <td className="px-4 py-2.5 text-mongodb-slate text-xs max-w-xs">
                  {a.eventNames.length > 0
                    ? a.eventNames.join(', ')
                    : <span className="text-gray-400">—</span>
                  }
                </td>
                <td className="px-4 py-2.5 text-xs max-w-xs">
                  {a.badges.length > 0
                    ? <span className="text-mongodb-forest">{a.badges.join(', ')}</span>
                    : <span className="text-gray-400">—</span>
                  }
                </td>
                <td className="px-4 py-2.5 text-right">
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-mongodb-green/20 text-mongodb-forest text-xs font-bold tabular-nums">
                    {a.score}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
