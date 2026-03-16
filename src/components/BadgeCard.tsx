'use client';

import { useState } from 'react';

interface BadgeEarner {
  name: string;
  emails: string[];
}

interface BadgeCardProps {
  name: string;
  link: string;
  totalEarned: number;
  earners: BadgeEarner[];
  attendedEmails?: Set<string>;
}

export function BadgeCard({ name, link, totalEarned, earners, attendedEmails }: BadgeCardProps) {
  const [open, setOpen] = useState(false);
  const sorted = [...earners].sort((a, b) => a.name.localeCompare(b.name));

  const attendedCount = attendedEmails
    ? earners.filter(e => e.emails.some(email => attendedEmails.has(email.toLowerCase()))).length
    : null;
  const nonAttendedCount = attendedCount !== null ? earners.length - attendedCount : null;

  return (
    <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between p-3 hover:bg-mongodb-mint/10 transition-all group text-left"
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <svg className="w-5 h-5 text-mongodb-forest shrink-0" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
          </svg>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-mongodb-evergreen group-hover:text-mongodb-forest">
              {name}
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-mongodb-slate">{totalEarned} earned</span>
              {attendedCount !== null && (
                <>
                  <span className="text-xs text-mongodb-slate">·</span>
                  <span className="text-xs font-medium text-mongodb-forest">{attendedCount} attendees</span>
                  <span className="text-xs text-mongodb-slate">·</span>
                  <span className="text-xs text-gray-400">{nonAttendedCount} non-attendees</span>
                </>
              )}
            </div>
          </div>
        </div>
        <svg
          className={`w-4 h-4 text-mongodb-slate group-hover:text-mongodb-forest shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none" stroke="currentColor" viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="border-t border-gray-100 px-3 py-2 bg-gray-50">
          {sorted.length > 0 ? (
            <ul className="space-y-1 max-h-64 overflow-y-auto">
              {sorted.map((e, i) => {
                const attended = attendedEmails
                  ? e.emails.some(email => attendedEmails.has(email.toLowerCase()))
                  : null;
                const displayEmails = e.emails.slice(0, 2).join(', ');
                return (
                  <li key={i} className="flex items-center gap-2 py-1.5 border-b border-gray-100 last:border-0">
                    <span className="text-xs text-mongodb-slate w-6 shrink-0 text-right">{i + 1}.</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-mongodb-evergreen">{e.name}</p>
                      {e.emails.length > 0 && (
                        <p className="text-xs text-mongodb-slate">{displayEmails}</p>
                      )}
                    </div>
                    {attended !== null && (
                      <span className={`shrink-0 text-xs font-medium px-2 py-0.5 rounded-full ${
                        attended
                          ? 'bg-mongodb-green/20 text-mongodb-forest'
                          : 'bg-gray-100 text-gray-400'
                      }`}>
                        {attended ? 'Attended' : 'Not attended'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-mongodb-slate py-1">No earner data available.</p>
          )}
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 block text-xs text-mongodb-forest hover:text-mongodb-green hover:underline break-all"
            >
              {link}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
