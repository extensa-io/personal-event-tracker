'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface PossibleMatch {
  badgedUserName: string;
  badgedUserEmails: string[];
  badges: string[];
  attendeeId: string;
  attendeeName: string;
  attendeeEmail: string;
  confidence: number;
}

interface Props {
  eventId: string;
  matches: PossibleMatch[];
  canEdit: boolean;
}

type Action = 'approve' | 'reject';

const matchKey = (match: PossibleMatch) => `${match.attendeeId}:${[...match.badgedUserEmails].sort().join(',')}`;

export function PossibleMatchReview({ eventId, matches, canEdit }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState<Record<string, Action>>({});
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyChanges = async () => {
    const resolutions = matches
      .filter(match => pending[matchKey(match)])
      .map(match => ({
        attendeeId: match.attendeeId,
        badgedUserEmails: match.badgedUserEmails,
        action: pending[matchKey(match)],
      }));
    if (!resolutions.length) return;

    setApplying(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/resolve-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolutions }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed (${res.status})`);
      }
      setPending({});
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply match decisions');
    } finally {
      setApplying(false);
    }
  };

  const toggle = (match: PossibleMatch, action: Action) => {
    const key = matchKey(match);
    setPending(current => {
      const next = { ...current };
      if (next[key] === action) delete next[key];
      else next[key] = action;
      return next;
    });
  };

  const pendingCount = Object.keys(pending).length;

  return (
    <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
      <p className="text-sm font-semibold text-yellow-800 mb-3">
        {matches.length} possible badge-earner match{matches.length > 1 ? 'es' : ''} need review
      </p>

      {error && (
        <div className="mb-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">
          {error}
        </div>
      )}

      <ul className="space-y-3">
        {matches.map((m) => {
          const key = matchKey(m);
          const selected = pending[key];
          return (
            <li key={key} className="text-xs text-yellow-900">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="leading-relaxed">
                  <span className="font-medium">{m.badgedUserName}</span>
                  {m.badgedUserEmails[0] && <span className="text-yellow-700"> ({m.badgedUserEmails[0]})</span>}
                  <span className="text-yellow-700"> → attendee </span>
                  <span className="font-medium">{m.attendeeName}</span>
                  {m.attendeeEmail && <span className="text-yellow-700"> ({m.attendeeEmail})</span>}
                  <span className="ml-1 inline-block rounded bg-yellow-200 px-1.5 py-0.5 font-medium text-yellow-800">
                    {m.confidence}% match
                  </span>
                  {selected && (
                    <span className="ml-2 font-semibold text-yellow-800">
                      {selected === 'approve' ? 'Confirming' : 'Not a match'} — pending
                    </span>
                  )}
                </div>

                {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggle(m, 'approve')}
                      disabled={applying}
                      aria-pressed={selected === 'approve'}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors disabled:opacity-50 ${selected === 'approve' ? 'bg-mongodb-green text-mongodb-evergreen ring-2 ring-mongodb-evergreen' : 'bg-mongodb-green text-mongodb-evergreen hover:bg-mongodb-green/90'}`}
                    >
                      Confirm match
                    </button>
                    <button
                      type="button"
                      onClick={() => toggle(m, 'reject')}
                      disabled={applying}
                      aria-pressed={selected === 'reject'}
                      className={`px-2.5 py-1 rounded-md border transition-colors disabled:opacity-50 ${selected === 'reject' ? 'border-yellow-700 bg-yellow-200 text-yellow-900 ring-2 ring-yellow-500' : 'border-yellow-400 text-yellow-800 hover:bg-yellow-100'}`}
                    >
                      Not a match
                    </button>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {canEdit && (
        <>
          <p className="mt-3 text-[11px] text-yellow-700">
            Confirming links the badge earner to the attendee (counts toward Badged Attendees). Not-a-match
            hides it permanently and counts the earner under Total Badges only. Decisions are saved together.
          </p>
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              onClick={applyChanges}
              disabled={applying || pendingCount === 0}
              className="px-3 py-1.5 rounded-md bg-yellow-800 text-white text-sm font-medium hover:bg-yellow-900 transition-colors disabled:opacity-50"
            >
              {applying ? 'Applying…' : `Apply changes${pendingCount ? ` (${pendingCount})` : ''}`}
            </button>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={() => setPending({})}
                disabled={applying}
                className="text-xs text-yellow-800 underline disabled:opacity-50"
              >
                Clear selections
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
