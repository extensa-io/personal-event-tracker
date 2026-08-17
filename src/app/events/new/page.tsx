import Link from 'next/link';
import { EventForm } from '@/components/EventForm';
import { getEventById } from '@/lib/actions/events';
import { stripPerEventData } from '@/lib/duplicate-event';

interface PageProps {
  searchParams: Promise<{ duplicate?: string }>;
}

export default async function NewEventPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const duplicateId = params.duplicate;

  let duplicateEvent = null;
  if (duplicateId) {
    const source = await getEventById(duplicateId);
    duplicateEvent = source ? stripPerEventData(source) : null;
  }

  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-mongodb-slate hover:text-mongodb-evergreen transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          Back to Events
        </Link>
        <h1 className="text-2xl font-bold text-mongodb-evergreen mt-4">
          {duplicateId ? 'Duplicate Event' : 'Create New Event'}
        </h1>
      </div>

      <EventForm event={duplicateEvent || undefined} isDuplicate={!!duplicateId} />
    </div>
  );
}
