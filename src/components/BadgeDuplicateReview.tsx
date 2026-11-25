'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface Earner {
  name: string;
  emails: string[];
  badges: string[];
}

interface ReviewGroup {
  attendeeId: string;
  attendeeName: string;
  earners: (Earner & { assignedAttendeeId?: string; hasAssignment?: boolean })[];
}

interface AttendeeOption {
  attendeeId: string;
  name: string;
  email: string;
}

interface Props {
  eventId: string;
  groups: ReviewGroup[];
  attendees: AttendeeOption[];
  canEdit: boolean;
}

type Decision = { attendeeId: string | null };
const earnerKey = (earner: Earner) => [...earner.emails].map(e => e.toLowerCase().trim()).sort().join('|');

export function BadgeDuplicateReview({ eventId, groups, attendees, canEdit }: Props) {
  const router = useRouter();
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (earner: Earner, attendeeId: string | null) => {
    setDecisions(current => ({ ...current, [earnerKey(earner)]: { attendeeId } }));
  };

  const apply = async () => {
    const assignments = Object.entries(decisions).map(([key, value]) => ({
      emails: key.split('|'),
      attendeeId: value.attendeeId,
    }));
    if (!assignments.length) return;
    setApplying(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/resolve-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed (${res.status})`);
      }
      setDecisions({});
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply assignments');
    } finally {
      setApplying(false);
    }
  };

  const selectedCount = Object.keys(decisions).length;
  return (
    <section className="p-4 bg-orange-50 border border-orange-200 rounded-lg">
      <h3 className="text-sm font-semibold text-orange-900 mb-1">
        {groups.length} badge-earner group{groups.length === 1 ? '' : 's'} need review
      </h3>
      <p className="text-xs text-orange-800 mb-3">
        Multiple badge-earner identities match the same attendee. Assign each identity to the right attendee, or mark it as not on the roster.
      </p>
      {error && <p className="mb-3 text-xs text-red-700">{error}</p>}
      <div className="space-y-4">
        {groups.map(group => (
          <div key={group.attendeeId} className="rounded-lg border border-orange-200 bg-white p-3">
            <p className="text-sm font-medium text-mongodb-evergreen mb-2">Roster attendee: {group.attendeeName}</p>
            <ul className="space-y-3">
              {group.earners.map(earner => {
                const key = earnerKey(earner);
                const decision = decisions[key];
                return (
                  <li key={key} className="text-xs text-mongodb-slate border-t border-gray-100 pt-3 first:border-0 first:pt-0">
                    <div className="font-medium text-mongodb-evergreen">{earner.name}</div>
                    <div className="break-all">{earner.emails.join(', ')}</div>
                    <div>{earner.badges.join(', ')}</div>
                    {canEdit && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <label className="text-xs">This earner is:</label>
                        <select
                          value={decision ? (decision.attendeeId ?? 'outside') : earner.hasAssignment ? (earner.assignedAttendeeId ?? 'outside') : group.attendeeId}
                          onChange={event => change(earner, event.target.value === 'outside' ? null : event.target.value)}
                          disabled={applying}
                          className="max-w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs"
                        >
                          {attendees.map(attendee => (
                            <option key={attendee.attendeeId} value={attendee.attendeeId}>
                              {attendee.name}{attendee.email ? ` (${attendee.email})` : ''}
                            </option>
                          ))}
                          <option value="outside">Not on attendee list</option>
                        </select>
                        {decision && <span className="font-medium text-orange-800">Pending</span>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {canEdit && (
        <div className="mt-3 flex items-center gap-3">
          <button type="button" onClick={apply} disabled={applying || selectedCount === 0}
            className="rounded-md bg-orange-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-900 disabled:opacity-50">
            {applying ? 'Applying…' : `Apply changes${selectedCount ? ` (${selectedCount})` : ''}`}
          </button>
          {selectedCount > 0 && <button type="button" onClick={() => setDecisions({})} disabled={applying} className="text-xs underline">Clear selections</button>}
        </div>
      )}
    </section>
  );
}
