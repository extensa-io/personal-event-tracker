'use client';

import { useState, useActionState } from 'react';
import { useRouter } from 'next/navigation';
import { createPlan } from '@/lib/actions/plans';

interface EventOption {
  _id: string;
  name: string;
  status: string;
  period: { date: string; fiscalYear: string; quarter: string };
  location: { virtual?: boolean; city: string; country: string };
}

interface CreatePlanFormProps {
  events: EventOption[];
}

export function CreatePlanForm({ events }: CreatePlanFormProps) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const toggleEvent = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  const handleSubmit = async () => {
    await createPlan(name, Array.from(selectedIds));
  };

  const [, formAction, isPending] = useActionState(handleSubmit, null);

  return (
    <form action={formAction} className="space-y-6">
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <label htmlFor="planName" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
          Plan Name *
        </label>
        <input
          type="text"
          id="planName"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
          placeholder="e.g., Banco Galicia Enablement Program"
        />
      </div>

      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <label className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-4">
          Select Events ({selectedIds.size} selected)
        </label>

        {events.length === 0 ? (
          <p className="text-sm text-mongodb-slate text-center py-4">All events are already assigned to plans.</p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {events.map(event => (
              <label
                key={event._id}
                className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  selectedIds.has(event._id)
                    ? 'border-mongodb-green bg-mongodb-green/5'
                    : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(event._id)}
                  onChange={() => toggleEvent(event._id)}
                  className="w-4 h-4 text-mongodb-green border-gray-300 rounded focus:ring-mongodb-green cursor-pointer"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-mongodb-evergreen">{event.name}</p>
                  <p className="text-xs text-mongodb-slate">
                    {event.location.virtual ? 'Virtual' : `${event.location.city}, ${event.location.country}`}
                    {' · '}{event.period.date}
                    {' · '}{event.period.fiscalYear} {event.period.quarter}
                  </p>
                </div>
                <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full shrink-0 ${
                  event.status === 'Completed' ? 'bg-green-100 text-green-700' :
                  event.status === 'In Progress' ? 'bg-amber-100 text-amber-700' :
                  'bg-blue-100 text-blue-700'
                }`}>
                  {event.status}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-4">
        <button
          type="button"
          onClick={() => router.back()}
          className="px-6 py-2.5 text-mongodb-slate hover:text-mongodb-evergreen transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending || selectedIds.size === 0 || !name.trim()}
          className="px-6 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isPending ? 'Creating...' : 'Create Plan'}
        </button>
      </div>
    </form>
  );
}
