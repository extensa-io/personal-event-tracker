import { cookies } from 'next/headers';
import { EventType } from '@/server/models/enums';
import { EVENT_FILTER_COOKIE, parseEventListFilters } from '@/lib/eventListFilters';
import { Suspense } from 'react';
import Link from 'next/link';
import { auth } from '@/auth';
import { getEventsByFiscalYear } from '@/lib/events';
import { getCurrentFiscalYear, getFiscalYearOptions } from '@/lib/fiscal-year';
import { FiltersDropdown } from '@/components/FiltersDropdown';
import { EventsList } from '@/components/EventsList';
import { AppHeader } from '@/components/AppHeader';
import { canCreateContent } from '@/lib/client/permissions';

interface PageProps {
  searchParams: Promise<{ fy?: string; q?: string; type?: string }>;
}

async function EventsContent({ fy, quarter, type }: { fy: string; quarter: string; type: string }) {
  const session = await auth();
  const events = await getEventsByFiscalYear(fy, quarter, type);
  return <EventsList events={events} userRole={session?.user?.role} />;
}

export default async function HomePage({ searchParams }: PageProps) {
  const session = await auth();
  const params = await searchParams;

  const fiscalYears = getFiscalYearOptions();
  const defaultFY = getCurrentFiscalYear();
  const persisted = parseEventListFilters((await cookies()).get(EVENT_FILTER_COOKIE)?.value);
  const selectedFY = params.fy || persisted.fy || defaultFY;
  const selectedQuarter = params.q || persisted.q || 'All';
  const requestedType = params.type ?? persisted.type ?? 'All';
  const selectedType = Object.values(EventType).includes(requestedType as EventType) ? requestedType : 'All';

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
              selectedType={selectedType}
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
          <EventsContent fy={selectedFY} quarter={selectedQuarter} type={selectedType} />
        </Suspense>
      </main>
    </div>
  );
}
