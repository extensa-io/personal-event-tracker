'use client';

import { useRouter, useSearchParams } from 'next/navigation';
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

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'All' && key === 'q') {
      params.delete('q');
    } else {
      params.set(key, value);
    }
    router.push(`/?${params.toString()}`);
  };

  return (
    <div className="flex gap-4">
      <div>
        <label htmlFor="fy" className="block text-sm font-medium text-gray-700 mb-1">
          Fiscal Year
        </label>
        <select
          id="fy"
          value={selectedFY}
          onChange={(e) => updateFilter('fy', e.target.value)}
          className="block w-32 px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        >
          {fiscalYears.map((fy) => (
            <option key={fy} value={fy}>
              {fy}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="quarter" className="block text-sm font-medium text-gray-700 mb-1">
          Quarter
        </label>
        <select
          id="quarter"
          value={selectedQuarter}
          onChange={(e) => updateFilter('q', e.target.value)}
          className="block w-32 px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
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
