'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { PlanWithStats } from '@/lib/plans';
import { UserRole } from '@/server/models/user';
import { canDeleteContent } from '@/lib/client/permissions';
import { deletePlan } from '@/lib/actions/plans';

interface PlanCardProps {
  plan: PlanWithStats;
  userRole?: UserRole;
}

export function PlanCard({ plan, userRole }: PlanCardProps) {
  const router = useRouter();
  const [showEvents, setShowEvents] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (!confirm(`Delete plan "${plan.name}"?`)) return;
    setIsDeleting(true);
    await deletePlan(plan._id);
    router.refresh();
  };

  return (
    <div className="bg-white rounded-xl p-6 border border-gray-100 hover:border-mongodb-green/30 hover:shadow-lg hover:shadow-mongodb-green/5 transition-all duration-200">
      <div className="flex justify-between items-start gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <Link href={`/plans/${plan._id}`} className="text-lg font-semibold text-mongodb-evergreen hover:text-mongodb-forest transition-colors">
              {plan.name}
            </Link>
            <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full bg-mongodb-mint text-mongodb-forest">
              {plan.eventCount} event{plan.eventCount !== 1 ? 's' : ''}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {canDeleteContent(userRole) && (
            <button
              onClick={handleDelete}
              disabled={isDeleting}
              className="p-2 text-mongodb-slate hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
              title="Delete plan"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="mt-5 pt-5 border-t border-gray-100 flex flex-wrap gap-6">
        {plan.stats.totalAttendees > 0 && (
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
              <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                <path d="M13 6a3 3 0 11-6 0 3 3 0 016 0zM18 8a2 2 0 11-4 0 2 2 0 014 0zM14 15a4 4 0 00-8 0v3h8v-3zM6 8a2 2 0 11-4 0 2 2 0 014 0zM16 18v-3a5.972 5.972 0 00-.75-2.906A3.005 3.005 0 0119 15v3h-3zM4.75 12.094A5.973 5.973 0 004 15v3H1v-3a3 3 0 013.75-2.906z" />
              </svg>
            </div>
            <div>
              <p className="text-xs text-mongodb-slate">Attendees</p>
              <p className="text-sm font-semibold text-mongodb-evergreen">{plan.stats.totalAttendees}</p>
            </div>
          </div>
        )}
        {plan.stats.badgedAttendees > 0 && (
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
              <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            </div>
            <div>
              <p className="text-xs text-mongodb-slate">Badged (unique)</p>
              <p className="text-sm font-semibold text-mongodb-evergreen">{plan.stats.badgedAttendees}</p>
            </div>
          </div>
        )}
        {plan.stats.badgesByAttendees > 0 && (
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
              <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            </div>
            <div>
              <p className="text-xs text-mongodb-slate">Badges (attendees)</p>
              <p className="text-sm font-semibold text-mongodb-evergreen">{plan.stats.badgesByAttendees}</p>
            </div>
          </div>
        )}
        {plan.stats.totalBadges > 0 && (
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
              <svg className="w-4 h-4 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            </div>
            <div>
              <p className="text-xs text-mongodb-slate">Badges (links)</p>
              <p className="text-sm font-semibold text-mongodb-evergreen">{plan.stats.totalBadges}</p>
            </div>
          </div>
        )}
      </div>

      {/* Events list */}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => setShowEvents(!showEvents)}
          className="flex items-center gap-2 text-sm text-mongodb-slate hover:text-mongodb-forest transition-colors"
        >
          <svg className={`w-4 h-4 transition-transform ${showEvents ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5l7 7-7 7" />
          </svg>
          {plan.eventCount} event{plan.eventCount !== 1 ? 's' : ''}
        </button>
        {showEvents && (
          <div className="mt-3 space-y-2 pl-6">
            {plan.events.map(event => (
              <Link key={event._id} href={`/events/${event._id}`} className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg hover:bg-mongodb-green/5 transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-mongodb-evergreen truncate">{event.name}</p>
                  <p className="text-xs text-mongodb-slate">
                    {event.location.virtual ? 'Virtual' : `${event.location.city}, ${event.location.country}`}
                    {' · '}{event.period.date}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 ml-2">
                  {event.stats.totalAttendees > 0 && (
                    <span className="hidden sm:block text-xs text-mongodb-slate">{event.stats.totalAttendees} att.</span>
                  )}
                  {event.stats.badgedAttendees > 0 && (
                    <span className="hidden sm:block text-xs text-mongodb-forest font-medium">{event.stats.badgedAttendees} badged</span>
                  )}
                  <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${
                    event.status === 'Completed' ? 'bg-green-100 text-green-700' :
                    event.status === 'In Progress' ? 'bg-amber-100 text-amber-700' :
                    'bg-blue-100 text-blue-700'
                  }`}>
                    {event.status}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
