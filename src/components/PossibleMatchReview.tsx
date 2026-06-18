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

export function PossibleMatchReview({ eventId, matches, canEdit }: Props) {
  const router = useRouter();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resolve = async (m: PossibleMatch, action: 'approve' | 'reject') => {
    setBusyKey(`${m.attendeeId}:${action}`);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/resolve-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendeeId: m.attendeeId, badgedUserEmails: m.badgedUserEmails, action }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed (${res.status})`);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve match');
    } finally {
      setBusyKey(null);
    }
  };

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
        {matches.map((m, i) => {
          const approving = busyKey === `${m.attendeeId}:approve`;
          const rejecting = busyKey === `${m.attendeeId}:reject`;
          const busy = approving || rejecting;
          return (
            <li key={`${m.attendeeId}-${i}`} className="text-xs text-yellow-900">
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
                </div>

                {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => resolve(m, 'approve')}
                      disabled={busy}
                      className="px-2.5 py-1 rounded-md bg-mongodb-green text-mongodb-evergreen font-medium hover:bg-mongodb-green/90 transition-colors disabled:opacity-50"
                    >
                      {approving ? 'Linking…' : 'Confirm match'}
                    </button>
                    <button
                      type="button"
                      onClick={() => resolve(m, 'reject')}
                      disabled={busy}
                      className="px-2.5 py-1 rounded-md border border-yellow-400 text-yellow-800 hover:bg-yellow-100 transition-colors disabled:opacity-50"
                    >
                      {rejecting ? 'Dismissing…' : 'Not a match'}
                    </button>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {canEdit && (
        <p className="mt-3 text-[11px] text-yellow-700">
          Confirming links the badge earner to the attendee (counts toward Badged Attendees). Not-a-match
          hides it permanently and counts the earner under Total Badges only.
        </p>
      )}
    </div>
  );
}
