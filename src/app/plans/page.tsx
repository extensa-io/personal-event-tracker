import { Suspense } from 'react';
import Link from 'next/link';
import { auth } from '@/auth';
import { getPlansWithStats } from '@/lib/plans';
import { PlanCard } from '@/components/PlanCard';
import { canCreateContent } from '@/lib/client/permissions';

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
    <>
      <div className="flex items-center justify-between mb-8">
        <h2 className="text-2xl font-bold text-mongodb-evergreen">Enablement Plans</h2>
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
      <Suspense fallback={<div className="text-center py-12 text-mongodb-slate">Loading plans...</div>}>
        <PlansContent />
      </Suspense>
    </>
  );
}
