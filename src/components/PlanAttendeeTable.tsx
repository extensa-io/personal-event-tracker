'use client';

import { useState } from 'react';

export interface PlanAttendeeEvent {
  name: string;
  virtual: boolean;
}

export interface PlanAttendeeRow {
  name: string;
  email: string;
  events: PlanAttendeeEvent[];
  badges: string[];
  score: number;
  hybrid: boolean;
}

type SortKey = 'name' | 'email' | 'score' | 'badges';
type SortDir = 'asc' | 'desc';

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <span className="ml-1 text-gray-300">↕</span>;
  return <span className="ml-1 text-mongodb-forest">{dir === 'asc' ? '↑' : '↓'}</span>;
}

function MonitorIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  );
}

function PinIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function BadgeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 20 20">
      <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
    </svg>
  );
}

function ParticipationIcons({ events }: { events: PlanAttendeeEvent[] }) {
  const hasVirtual = events.some(e => e.virtual);
  const hasInPerson = events.some(e => !e.virtual);
  return (
    <span className="inline-flex items-center gap-1.5">
      {hasVirtual && (
        <span title="Attended virtual event(s)" className="text-mongodb-forest">
          <MonitorIcon className="w-4 h-4" />
        </span>
      )}
      {hasInPerson && (
        <span title="Attended in-person event(s)" className="text-mongodb-forest">
          <PinIcon className="w-4 h-4" />
        </span>
      )}
    </span>
  );
}

function ExpandedDetail({ attendee }: { attendee: PlanAttendeeRow }) {
  const virtualEvents = attendee.events.filter(e => e.virtual);
  const inPersonEvents = attendee.events.filter(e => !e.virtual);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-8 px-4 sm:px-8 py-4 sm:py-5 bg-mongodb-mint/10 border-t border-mongodb-green/20">
      {/* Badges */}
      <div>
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

      {/* Events */}
      <div>
        <h4 className="text-xs font-semibold text-mongodb-slate uppercase tracking-wider mb-3">
          Events ({attendee.events.length})
        </h4>
        <div className="space-y-4">
          {virtualEvents.length > 0 && (
            <div>
              <p className="text-xs font-medium text-mongodb-slate mb-1.5 flex items-center gap-1">
                <MonitorIcon className="w-3.5 h-3.5" /> Virtual
              </p>
              <ul className="space-y-1">
                {virtualEvents.map((e, i) => (
                  <li key={i} className="text-sm text-mongodb-evergreen pl-5">{e.name}</li>
                ))}
              </ul>
            </div>
          )}
          {inPersonEvents.length > 0 && (
            <div>
              <p className="text-xs font-medium text-mongodb-slate mb-1.5 flex items-center gap-1">
                <PinIcon className="w-3.5 h-3.5" /> In-person
              </p>
              <ul className="space-y-1">
                {inPersonEvents.map((e, i) => (
                  <li key={i} className="text-sm text-mongodb-evergreen pl-5">{e.name}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PlanAttendeeTable({ attendees }: { attendees: PlanAttendeeRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir(key === 'score' ? 'desc' : 'asc'); }
  }

  function toggleExpand(key: string) {
    setExpandedKey(prev => prev === key ? null : key);
  }

  const sorted = [...attendees].sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'name')   cmp = a.name.localeCompare(b.name);
    else if (sortKey === 'email')  cmp = a.email.localeCompare(b.email);
    else if (sortKey === 'score')  cmp = a.score - b.score;
    else if (sortKey === 'badges') cmp = a.badges.length - b.badges.length;
    return sortDir === 'asc' ? cmp : -cmp;
  });

  function thClass(align: 'left' | 'right' | 'center' = 'left') {
    return `px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider cursor-pointer select-none hover:text-mongodb-forest text-${align}`;
  }

  return (
    <details className="group" open>
      <summary className="flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4 px-8">
        <svg className="w-4 h-4 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        Attendees ({attendees.length})
      </summary>
      <div className="overflow-x-auto border-t border-gray-100">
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
              <th className="px-4 py-2.5 text-xs font-semibold text-mongodb-slate uppercase tracking-wider text-center">
                Participation
              </th>
              <th className={thClass('right')} onClick={() => handleSort('badges')}>
                Badges<SortIcon active={sortKey === 'badges'} dir={sortDir} />
              </th>
              <th className={thClass('right')} onClick={() => handleSort('score')}>
                Score<SortIcon active={sortKey === 'score'} dir={sortDir} />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {sorted.map((a, i) => {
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
                    <td className="px-4 py-2.5 text-center">
                      <ParticipationIcons events={a.events} />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {a.badges.length > 0
                        ? <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-mongodb-green/20 text-mongodb-forest text-xs font-bold tabular-nums">{a.badges.length}</span>
                        : <span className="text-gray-400">—</span>
                      }
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-mongodb-green/20 text-mongodb-forest text-xs font-bold tabular-nums">
                        {a.score}
                      </span>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr key={`${key}-detail`}>
                      <td colSpan={6} className="p-0">
                        <ExpandedDetail attendee={a} />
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
