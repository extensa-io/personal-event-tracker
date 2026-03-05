import { Suspense } from 'react';
import Link from 'next/link';
import { auth, signOut } from '@/auth';
import { getPlansWithStats } from '@/lib/plans';
import { Navigation } from '@/components/Navigation';
import { PlanCard } from '@/components/PlanCard';
import { canCreateContent, getRoleBadgeColor, getRoleDisplayName } from '@/lib/client/permissions';

async function PlansContent() {
  const session = await auth();
  const plans = await getPlansWithStats();

  if (plans.length === 0) {
    return (
      <div className="text-center py-16">
        <div className="w-16 h-16 mx-auto mb-4 bg-mongodb-mint rounded-full flex items-center justify-center">
          <svg className="w-8 h-8 text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
          </svg>
        </div>
        <p className="text-mongodb-slate">No enablement plans yet.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {plans.map(plan => (
        <PlanCard key={plan._id} plan={plan} userRole={session?.user?.role} />
      ))}
    </div>
  );
}

export default async function PlansPage() {
  const session = await auth();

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
          <div>
            <h2 className="text-2xl font-bold text-mongodb-evergreen">Enablement Plans</h2>
            <p className="text-sm text-mongodb-slate mt-1">Group related events to see consolidated stats</p>
          </div>

          {canCreateContent(session?.user?.role) && (
            <Link
              href="/plans/new"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Create Plan
            </Link>
          )}
        </div>

        <Suspense
          fallback={
            <div className="text-center py-12 text-mongodb-slate">Loading plans...</div>
          }
        >
          <PlansContent />
        </Suspense>
      </main>
    </div>
  );
}
