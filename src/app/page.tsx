import { Suspense } from 'react';
import { auth, signOut } from '@/auth';
import { getEventsByFiscalYear } from '@/lib/events';
import { getCurrentFiscalYear, getFiscalYearOptions } from '@/lib/fiscal-year';
import { FiltersDropdown } from '@/components/FiltersDropdown';
import { EventsList } from '@/components/EventsList';

interface PageProps {
  searchParams: Promise<{ fy?: string; q?: string }>;
}

async function EventsContent({ fy, quarter }: { fy: string; quarter: string }) {
  const events = await getEventsByFiscalYear(fy, quarter);
  return <EventsList events={events} />;
}

export default async function HomePage({ searchParams }: PageProps) {
  const session = await auth();
  const params = await searchParams;

  const fiscalYears = getFiscalYearOptions();
  const defaultFY = getCurrentFiscalYear();
  const selectedFY = params.fy || defaultFY;
  const selectedQuarter = params.q || 'All';

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center">
            <h1 className="text-2xl font-bold text-gray-900">Event Tracker</h1>
            <div className="flex items-center gap-4">
              <span className="text-sm text-gray-600">{session?.user?.email}</span>
              <form
                action={async () => {
                  'use server';
                  await signOut({ redirectTo: '/auth/signin' });
                }}
              >
                <button
                  type="submit"
                  className="text-sm text-gray-500 hover:text-gray-700"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-8">
          <Suspense fallback={<div>Loading filters...</div>}>
            <FiltersDropdown
              fiscalYears={fiscalYears}
              selectedFY={selectedFY}
              selectedQuarter={selectedQuarter}
            />
          </Suspense>
        </div>

        <Suspense
          fallback={
            <div className="text-center py-12 text-gray-500">Loading events...</div>
          }
        >
          <EventsContent fy={selectedFY} quarter={selectedQuarter} />
        </Suspense>
      </main>
    </div>
  );
}
