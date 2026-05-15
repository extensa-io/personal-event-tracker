'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { addEventToPlan, removeEventFromPlan } from '@/lib/actions/plans';

export interface PlanEventOption {
  _id: string;
  name: string;
  status: string;
  period: { date: string; fiscalYear: string; quarter: string };
  location: { virtual?: boolean; city: string; country: string };
  totalAttendees: number;
  badgedAttendees: number;
  badgesByAttendees: number;
  totalBadges: number;
}

interface PlanEventManagerProps {
  planId: string;
  assignedEvents: PlanEventOption[];
  unassignedEvents: PlanEventOption[];
}

function Spinner() {
  return (
    <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
    </svg>
  );
}

function statusClass(status: string) {
  return status === 'Completed'   ? 'bg-green-100 text-green-700' :
         status === 'In Progress' ? 'bg-amber-100 text-amber-700' :
                                    'bg-blue-100 text-blue-700';
}

export function PlanEventManager({ planId, assignedEvents, unassignedEvents }: PlanEventManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  const handleRemove = (eventId: string) => {
    setActiveEventId(eventId);
    startTransition(async () => {
      await removeEventFromPlan(planId, eventId);
      setActiveEventId(null);
      router.refresh();
    });
  };

  const handleAdd = (eventId: string) => {
    setActiveEventId(eventId);
    startTransition(async () => {
      await addEventToPlan(planId, eventId);
      setActiveEventId(null);
      setShowAdd(false);
      router.refresh();
    });
  };

  return (
    <div className="py-4 sm:py-6">
      <div className="flex items-center justify-between px-4 sm:px-8 mb-1">
        <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide">
          Events ({assignedEvents.length})
        </h2>
        <button
          onClick={() => setShowAdd(v => !v)}
          disabled={isPending || unassignedEvents.length === 0}
          title={unassignedEvents.length === 0 ? 'No unassigned events available' : undefined}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-mongodb-forest hover:text-mongodb-evergreen transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {showAdd ? (
            <>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
              Cancel
            </>
          ) : (
            <>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add event
            </>
          )}
        </button>
      </div>

      {showAdd && (
        <div className="mx-4 sm:mx-8 mb-4 border border-gray-200 rounded-xl overflow-hidden">
          <div className="bg-mongodb-mist px-4 py-2.5 border-b border-gray-200">
            <p className="text-xs font-semibold text-mongodb-slate uppercase tracking-wide">
              Available events ({unassignedEvents.length})
            </p>
          </div>
          <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
            {unassignedEvents.map(e => {
              const isActive = activeEventId === e._id;
              return (
                <div key={e._id} className="flex items-center justify-between px-4 py-3 hover:bg-mongodb-green/5 transition-colors">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-mongodb-evergreen truncate">{e.name}</p>
                    <p className="text-xs text-mongodb-slate">
                      {e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`}
                      {' · '}{e.period.date}
                      <span className="hidden sm:inline">{' · '}{e.period.fiscalYear} {e.period.quarter}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-3">
                    <span className={`hidden sm:inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${statusClass(e.status)}`}>
                      {e.status}
                    </span>
                    <button
                      onClick={() => handleAdd(e._id)}
                      disabled={isPending}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-mongodb-green text-mongodb-evergreen rounded-lg hover:bg-mongodb-green/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {isActive ? <Spinner /> : (
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                      )}
                      Add
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="divide-y divide-gray-50">
        {assignedEvents.length === 0 ? (
          <p className="px-4 sm:px-8 py-3 text-sm text-mongodb-slate">No events in this plan.</p>
        ) : (
          assignedEvents.map(e => {
            const isActive = activeEventId === e._id;
            return (
              <div key={e._id} className="flex items-center justify-between py-3 px-4 sm:px-8 hover:bg-mongodb-green/5 transition-colors">
                <div className="min-w-0 flex-1">
                  <Link href={`/events/${e._id}`} className="text-sm font-medium text-mongodb-evergreen hover:underline line-clamp-1">
                    {e.name}
                  </Link>
                  <p className="text-xs text-mongodb-slate">
                    {e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`}
                    {' · '}{e.period.date}
                  </p>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0 ml-2">
                  {e.totalAttendees > 0 && (
                    <span className="hidden sm:block text-xs text-mongodb-slate">
                      <span className="font-medium text-mongodb-evergreen">{e.totalAttendees}</span> att.
                    </span>
                  )}
                  {e.badgedAttendees > 0 && (
                    <span className="hidden sm:block text-xs text-mongodb-slate">
                      <span className="font-medium text-mongodb-forest">{e.badgedAttendees}</span> badged
                    </span>
                  )}
                  {e.badgesByAttendees > 0 && (
                    <span className="hidden md:block text-xs text-mongodb-slate">
                      <span className="font-medium text-mongodb-forest">{e.badgesByAttendees}</span> badges (att.)
                    </span>
                  )}
                  {e.totalBadges > 0 && (
                    <span className="hidden md:block text-xs text-mongodb-slate">
                      <span className="font-medium text-mongodb-forest">{e.totalBadges}</span> badges (links)
                    </span>
                  )}
                  <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${statusClass(e.status)}`}>
                    {e.status}
                  </span>
                  <button
                    onClick={() => handleRemove(e._id)}
                    disabled={isPending}
                    title="Remove from plan"
                    className="p-1 rounded text-mongodb-slate hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {isActive ? <Spinner /> : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
