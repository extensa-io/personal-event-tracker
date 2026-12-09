import { Suspense } from 'react';
import { getCurrentFiscalYear, getFiscalYearOptions } from '@/lib/fiscal-year';
import { FiltersDropdown } from '@/components/FiltersDropdown';
import { StatsContent } from '@/components/StatsContent';
import { StatsSharing } from '@/components/StatsSharing';
import { findAllPresenters } from '@/server/repositories/presenterRepository';

interface PageProps {
  searchParams: Promise<{ fy?: string; q?: string; presenter?: string }>;
}

export default async function StatsPage({ searchParams }: PageProps) {
  const params = await searchParams;

  const fiscalYears = getFiscalYearOptions();
  const presenterNames = [...new Set((await findAllPresenters()).map(p => p.name))];
  const defaultFY = getCurrentFiscalYear();
  const selectedFY = params.fy || defaultFY;
  const selectedQuarter = params.q || 'All';
  const selectedPresenter = params.presenter || 'All';

  return (
    <>
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-mongodb-evergreen mb-2">Event Statistics</h1>
        <p className="text-mongodb-slate">Aggregated metrics for the selected filters</p>
      </div>

      <StatsSharing key={`${selectedFY}:${selectedQuarter}:${selectedPresenter}`} fy={selectedFY} quarter={selectedQuarter} presenter={selectedPresenter} />

      <div className="mb-6">
        <Suspense fallback={<div className="text-mongodb-slate">Loading filters...</div>}>
          <FiltersDropdown
            fiscalYears={fiscalYears}
            selectedFY={selectedFY}
            selectedQuarter={selectedQuarter}
            presenters={presenterNames}
            selectedPresenter={selectedPresenter}
          />
        </Suspense>
      </div>

      <Suspense
        key={`${selectedFY}:${selectedQuarter}:${selectedPresenter}`}
        fallback={
          <div className="text-center py-12 text-mongodb-slate">Loading statistics...</div>
        }
      >
        <StatsContent fy={selectedFY} quarter={selectedQuarter} presenter={selectedPresenter} />
      </Suspense>
    </>
  );
}
