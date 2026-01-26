'use client';

import { useActionState } from 'react';
import { useRouter } from 'next/navigation';
import { EventType, Region } from '@/server/models/enums';
import { QUARTERS, getFiscalYearOptions } from '@/lib/fiscal-year';
import { createEvent, updateEvent, type EventFormData } from '@/lib/actions/events';

interface EventFormProps {
  event?: {
    _id: string;
    name: string;
    type: string;
    location: { city: string; country: string; region: string };
    language: string;
    period: { date: string; fiscalYear: string; quarter: string };
    landingPage: string;
  };
}

export function EventForm({ event }: EventFormProps) {
  const router = useRouter();
  const isEditing = !!event;
  const fiscalYears = getFiscalYearOptions();

  const handleSubmit = async (prevState: unknown, formData: FormData) => {
    const data: EventFormData = {
      name: formData.get('name') as string,
      type: formData.get('type') as string,
      location: {
        city: formData.get('city') as string,
        country: formData.get('country') as string,
        region: formData.get('region') as string,
      },
      language: formData.get('language') as string,
      period: {
        date: formData.get('date') as string,
        fiscalYear: formData.get('fiscalYear') as string,
        quarter: formData.get('quarter') as string,
      },
      landingPage: formData.get('landingPage') as string,
    };

    if (isEditing) {
      await updateEvent(event._id, data);
    } else {
      await createEvent(data);
    }
  };

  const [, formAction, isPending] = useActionState(handleSubmit, null);

  return (
    <form action={formAction} className="space-y-8">
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-6">Event Details</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="md:col-span-2">
            <label htmlFor="name" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Event Name *
            </label>
            <input
              type="text"
              id="name"
              name="name"
              required
              defaultValue={event?.name}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="e.g., MongoDB World 2024"
            />
          </div>

          <div>
            <label htmlFor="type" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Event Type *
            </label>
            <select
              id="type"
              name="type"
              required
              defaultValue={event?.type}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select type...</option>
              {Object.values(EventType).map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="language" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Language *
            </label>
            <input
              type="text"
              id="language"
              name="language"
              required
              defaultValue={event?.language || 'English'}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="e.g., English"
            />
          </div>

          <div>
            <label htmlFor="landingPage" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Landing Page URL
            </label>
            <input
              type="url"
              id="landingPage"
              name="landingPage"
              defaultValue={event?.landingPage}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="https://..."
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-6">Location</h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <label htmlFor="city" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              City *
            </label>
            <input
              type="text"
              id="city"
              name="city"
              required
              defaultValue={event?.location.city}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="e.g., New York"
            />
          </div>

          <div>
            <label htmlFor="country" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Country *
            </label>
            <input
              type="text"
              id="country"
              name="country"
              required
              defaultValue={event?.location.country}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="e.g., USA"
            />
          </div>

          <div>
            <label htmlFor="region" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Region *
            </label>
            <select
              id="region"
              name="region"
              required
              defaultValue={event?.location.region}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select region...</option>
              {Object.values(Region).map((region) => (
                <option key={region} value={region}>
                  {region}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-6">Period</h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <label htmlFor="date" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Date *
            </label>
            <input
              type="date"
              id="date"
              name="date"
              required
              defaultValue={event?.period.date}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
            />
          </div>

          <div>
            <label htmlFor="fiscalYear" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Fiscal Year *
            </label>
            <select
              id="fiscalYear"
              name="fiscalYear"
              required
              defaultValue={event?.period.fiscalYear}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select fiscal year...</option>
              {fiscalYears.map((fy) => (
                <option key={fy} value={fy}>
                  {fy}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="quarter" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Quarter *
            </label>
            <select
              id="quarter"
              name="quarter"
              required
              defaultValue={event?.period.quarter}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select quarter...</option>
              {QUARTERS.map((q) => (
                <option key={q} value={q}>
                  {q}
                </option>
              ))}
            </select>
          </div>
        </div>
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
          disabled={isPending}
          className="px-6 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isPending ? 'Saving...' : isEditing ? 'Update Event' : 'Create Event'}
        </button>
      </div>
    </form>
  );
}
