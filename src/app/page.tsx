import { Suspense } from 'react';
import Link from 'next/link';
import { auth, signOut } from '@/auth';
import { getEventsByFiscalYear } from '@/lib/events';
import { getCurrentFiscalYear, getFiscalYearOptions } from '@/lib/fiscal-year';
import { FiltersDropdown } from '@/components/FiltersDropdown';
import { EventsList } from '@/components/EventsList';
import { Navigation } from '@/components/Navigation';
import { canCreateContent, getRoleBadgeColor, getRoleDisplayName } from '@/lib/client/permissions';

interface PageProps {
  searchParams: Promise<{ fy?: string; q?: string }>;
}

async function EventsContent({ fy, quarter }: { fy: string; quarter: string }) {
  const session = await auth();
  const events = await getEventsByFiscalYear(fy, quarter);
  return <EventsList events={events} userRole={session?.user?.role} />;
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
      <header className="bg-mongodb-evergreen">
        <div className="max-w-7xl mx-auto px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-8">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-mongodb-green rounded-md flex items-center justify-center">
                  <svg className="w-5 h-5 text-mongodb-evergreen" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                  </svg>
                </div>
                <h1 className="text-xl font-semibold text-white tracking-tight">
                  Event Tracker
                </h1>
              </div>
              <Navigation userRole={session?.user?.role} />
            </div>
            <div className="flex items-center gap-6">
              {session?.user?.role && (
                <span className={`px-2 py-1 text-xs font-medium rounded-md ${getRoleBadgeColor(session.user.role)}`}>
                  {getRoleDisplayName(session.user.role)}
                </span>
              )}
              <span className="text-sm text-mongodb-slate">{session?.user?.email}</span>
              <form
                action={async () => {
                  'use server';
                  await signOut({ redirectTo: '/auth/signin' });
                }}
              >
                <button
                  type="submit"
                  className="text-sm text-mongodb-slate hover:text-white transition-colors"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-8">
          <Suspense fallback={<div className="text-mongodb-slate">Loading filters...</div>}>
            <FiltersDropdown
              fiscalYears={fiscalYears}
              selectedFY={selectedFY}
              selectedQuarter={selectedQuarter}
            />
          </Suspense>

          {canCreateContent(session?.user?.role) && (
            <Link
              href="/events/new"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add Event
            </Link>
          )}
        </div>

        <Suspense
          fallback={
            <div className="text-center py-12 text-mongodb-slate">Loading events...</div>
          }
        >
          <EventsContent fy={selectedFY} quarter={selectedQuarter} />
        </Suspense>
      </main>
    </div>
  );
}
