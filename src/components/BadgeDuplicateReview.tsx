'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

interface Earner {
  name: string;
  emails: string[];
  badges: string[];
}

interface ReviewGroup {
  attendeeId: string | null;
  attendeeName: string;
  earners: (Earner & { assignedAttendeeId?: string | null; hasAssignment?: boolean })[];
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
  const [search, setSearch] = useState<Record<string, string>>({});
  const [choosingOther, setChoosingOther] = useState<Record<string, boolean>>({});
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attendeeById = useMemo(() => new Map(attendees.map(attendee => [attendee.attendeeId, attendee])), [attendees]);

  const choose = (earner: Earner, attendeeId: string | null) => {
    setDecisions(current => ({ ...current, [earnerKey(earner)]: { attendeeId } }));
    setChoosingOther(current => ({ ...current, [earnerKey(earner)]: false }));
  };

  const apply = async () => {
    const assignments = pendingAssignments.map(([key, value]) => ({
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

  const pendingAssignments = Object.entries(decisions).filter(([key, decision]) => {
    for (const group of groups) {
      const earner = group.earners.find(item => earnerKey(item) === key);
      if (!earner) continue;
      const initialTarget = earner.hasAssignment ? (earner.assignedAttendeeId ?? null) : group.attendeeId;
      return !earner.hasAssignment || decision.attendeeId !== initialTarget;
    }
    return false;
  });
  const selectedCount = pendingAssignments.length;
  return (
    <section className="p-4 bg-orange-50 border border-orange-200 rounded-lg">
      <h3 className="text-sm font-semibold text-orange-900 mb-1">
        {groups.length} badge-earner group{groups.length === 1 ? '' : 's'} need review
      </h3>
      <p className="text-xs text-orange-800 mb-3">
        Multiple badge-earner identities match the same attendee. Confirm each person, choose another attendee, or mark them off-roster.
      </p>
      {error && <p className="mb-3 text-xs text-red-700">{error}</p>}
      <div className="space-y-4">
        {groups.map(group => (
          <div key={group.attendeeId} className="rounded-lg border border-orange-200 bg-white p-3">
            <p className="text-sm font-medium text-mongodb-evergreen mb-2">Matched roster attendee: {group.attendeeName}</p>
            <ul className="space-y-3">
              {group.earners.map(earner => {
                const key = earnerKey(earner);
                const decision = decisions[key];
                const initialTarget = earner.hasAssignment ? (earner.assignedAttendeeId ?? null) : group.attendeeId;
                const currentTarget = decision ? decision.attendeeId : initialTarget;
                const isDirty = !!decision && (!earner.hasAssignment || decision.attendeeId !== initialTarget);
                const otherMatches = attendees.filter(attendee => {
                  const query = (search[key] ?? '').trim().toLowerCase();
                  return attendee.attendeeId !== group.attendeeId && query.length > 0 &&
                    `${attendee.name} ${attendee.email}`.toLowerCase().includes(query);
                }).slice(0, 8);
                return (
                  <li key={key} className="text-xs text-mongodb-slate border-t border-gray-100 pt-3 first:border-0 first:pt-0">
                    <div className="font-medium text-mongodb-evergreen">{earner.name}</div>
                    <div className="break-all">{earner.emails.join(', ')}</div>
                    <div>{earner.badges.join(', ')}</div>
                    {canEdit && (
                      <div className="mt-2 space-y-2">
                        <div className="flex flex-wrap gap-2">
                          {group.attendeeId && <button type="button" onClick={() => choose(earner, group.attendeeId)} disabled={applying}
                            aria-pressed={currentTarget === group.attendeeId}
                            className={`rounded border px-2.5 py-1 font-medium disabled:opacity-50 ${currentTarget === group.attendeeId ? 'border-green-700 bg-green-100 text-green-900' : 'border-gray-300 hover:bg-gray-50'}`}>
                            Same person
                          </button>}
                          {!group.attendeeId && <button type="button" disabled={applying}
                            onClick={() => choose(earner, 'new')}
                            className="rounded border border-gray-300 px-2.5 py-1 hover:bg-gray-50 disabled:opacity-50">
                            Add attendee
                          </button>}
                          <button type="button" onClick={() => setChoosingOther(current => ({ ...current, [key]: !current[key] }))} disabled={applying}
                            className="rounded border border-gray-300 px-2.5 py-1 hover:bg-gray-50 disabled:opacity-50">
                            Different attendee…
                          </button>
                          <button type="button" onClick={() => choose(earner, null)} disabled={applying}
                            aria-pressed={currentTarget === null}
                            className={`rounded border px-2.5 py-1 disabled:opacity-50 ${currentTarget === null ? 'border-orange-700 bg-orange-100 text-orange-900' : 'border-gray-300 hover:bg-gray-50'}`}>
                            Not on list
                          </button>
                          {isDirty && <span className="self-center font-semibold text-orange-800">Pending</span>}
                        </div>
                        {choosingOther[key] && (
                          <div className="max-w-lg">
                            <input
                              type="search"
                              value={search[key] ?? ''}
                              onChange={event => setSearch(current => ({ ...current, [key]: event.target.value }))}
                              placeholder="Search attendees by name or email"
                              disabled={applying}
                              className="w-full rounded border border-gray-300 px-2.5 py-2 text-sm"
                            />
                            {search[key]?.trim() && (
                              <ul className="mt-1 max-h-48 overflow-y-auto rounded border border-gray-200 bg-white shadow-sm">
                                {otherMatches.length ? otherMatches.map(attendee => (
                                  <li key={attendee.attendeeId}>
                                    <button type="button" onClick={() => choose(earner, attendee.attendeeId)} disabled={applying}
                                      className="w-full px-3 py-2 text-left hover:bg-orange-50">
                                      <span className="font-medium text-mongodb-evergreen">{attendee.name}</span>
                                      {attendee.email && <span className="ml-2 text-mongodb-slate">{attendee.email}</span>}
                                    </button>
                                  </li>
                                )) : <li className="px-3 py-2 text-gray-500">No matching attendees</li>}
                              </ul>
                            )}
                          </div>
                        )}
                        {currentTarget && currentTarget !== group.attendeeId && (
                          <p className="text-xs text-green-800">{currentTarget === 'new' ? 'Will add as an attendee' : `Assigned to ${attendeeById.get(currentTarget)?.name ?? 'another attendee'}`}</p>
                        )}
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
