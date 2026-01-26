import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EventForm } from '@/components/EventForm';
import { getEventById } from '@/lib/actions/events';

interface EditEventPageProps {
  params: Promise<{ id: string }>;
}

export default async function EditEventPage({ params }: EditEventPageProps) {
  const { id } = await params;
  const event = await getEventById(id);

  if (!event) {
    notFound();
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
        <h1 className="text-2xl font-bold text-mongodb-evergreen mt-4">Edit Event</h1>
        <p className="text-mongodb-slate mt-1">Update the event details below.</p>
      </div>

      <EventForm event={event} />
    </div>
  );
}
