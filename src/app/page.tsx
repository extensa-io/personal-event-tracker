import { Suspense } from 'react';
import Link from 'next/link';
import { auth } from '@/auth';
import { getEventsByFiscalYear } from '@/lib/events';
import { getCurrentFiscalYear, getFiscalYearOptions } from '@/lib/fiscal-year';
import { FiltersDropdown } from '@/components/FiltersDropdown';
import { EventsList } from '@/components/EventsList';
import { findEventsWithPendingDuplicateReviews } from '@/server/repositories/attendeeReviewRepository';
import { AppHeader } from '@/components/AppHeader';
import { canCreateContent } from '@/lib/client/permissions';

interface PageProps {
  searchParams: Promise<{ fy?: string; q?: string }>;
}

async function EventsContent({ fy, quarter }: { fy: string; quarter: string }) {
  const session = await auth();
  const events = await getEventsByFiscalYear(fy, quarter);
  const eventsNeedingBadgeDuplicateReview = events.length ? await findEventsWithPendingDuplicateReviews(events.map(event => event._id.toHexString())) : new Set<string>();
  return <EventsList events={events} eventsNeedingBadgeDuplicateReview={eventsNeedingBadgeDuplicateReview} userRole={session?.user?.role} />;
}

export default async function HomePage({ searchParams }: PageProps) {
  const session = await auth();
  const params = await searchParams;

  const fiscalYears = getFiscalYearOptions();
  const defaultFY = getCurrentFiscalYear();
  const selectedFY = params.fy || defaultFY;
  const selectedQuarter = params.q || 'All';

  return (
    <div className="min-h-screen bg-mongodb-mist">
      <AppHeader />

      <main className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between mb-8 gap-4">
          <Suspense fallback={<div className="text-mongodb-slate">Loading filters...</div>}>
            <FiltersDropdown
              fiscalYears={fiscalYears}
              selectedFY={selectedFY}
              selectedQuarter={selectedQuarter}
            />
          </Suspense>

          {canCreateContent(session?.user?.role) && (
            <div className="flex items-center gap-3 shrink-0">
              <Link
                href="/events/new"
                className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span className="hidden sm:inline">Add Event</span>
              </Link>
            </div>
          )}
        </div>

        <Suspense fallback={<div className="text-center py-12 text-mongodb-slate">Loading events...</div>}>
          <EventsContent fy={selectedFY} quarter={selectedQuarter} />
        </Suspense>
      </main>
    </div>
  );
}
