'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { QUARTERS } from '@/lib/fiscal-year';

interface FiltersDropdownProps {
  fiscalYears: string[];
  selectedFY: string;
  selectedQuarter: string;
}

export function FiltersDropdown({
  fiscalYears,
  selectedFY,
  selectedQuarter,
}: FiltersDropdownProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'All' && key === 'q') {
      params.delete('q');
    } else {
      params.set(key, value);
    }
    router.push(`${pathname}?${params.toString()}`);
  };

  return (
    <div className="flex items-center gap-4">
      <div>
        <label htmlFor="fy" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
          Fiscal Year
        </label>
        <select
          id="fy"
          value={selectedFY}
          onChange={(e) => updateFilter('fy', e.target.value)}
          className="block w-36 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen font-medium focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent transition-shadow cursor-pointer"
        >
          {fiscalYears.map((fy) => (
            <option key={fy} value={fy}>
              {fy}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="quarter" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
          Quarter
        </label>
        <select
          id="quarter"
          value={selectedQuarter}
          onChange={(e) => updateFilter('q', e.target.value)}
          className="block w-36 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen font-medium focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent transition-shadow cursor-pointer"
        >
          <option value="All">All</option>
          {QUARTERS.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
