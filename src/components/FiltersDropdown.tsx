'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { EventType } from '@/server/models/enums';
import { EVENT_FILTER_COOKIE } from '@/lib/eventListFilters';
import { QUARTERS } from '@/lib/fiscal-year';

interface FiltersDropdownProps {
  fiscalYears: string[];
  selectedFY: string;
  selectedQuarter: string;
  presenters?: string[];
  selectedPresenter?: string;
  selectedType?: string;
}

export function FiltersDropdown({
  fiscalYears,
  selectedFY,
  selectedQuarter,
  presenters,
  selectedPresenter = 'All',
  selectedType,
}: FiltersDropdownProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (selectedType !== undefined) {
      params.set('fy', selectedFY); params.set('q', selectedQuarter); params.set('type', selectedType);
      params.set(key, value);
      const scope = { fy: params.get('fy'), q: params.get('q'), type: params.get('type') };
      document.cookie = `${EVENT_FILTER_COOKIE}=${encodeURIComponent(JSON.stringify(scope))}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    } else if (value === 'All' && (key === 'q' || key === 'presenter')) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
    router.push(`${pathname}?${params.toString()}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-3 sm:gap-4">
      <div>
        <label htmlFor="fy" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
          Fiscal Year
        </label>
        <select
          id="fy"
          value={selectedFY}
          onChange={(e) => updateFilter('fy', e.target.value)}
          className="block w-32 sm:w-36 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen font-medium focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent transition-shadow cursor-pointer"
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
          className="block w-32 sm:w-36 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen font-medium focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent transition-shadow cursor-pointer"
        >
          <option value="All">All</option>
          {QUARTERS.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>
      </div>

      {selectedType !== undefined && <div>
        <label htmlFor="event-type" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">Event type</label>
        <select id="event-type" value={selectedType} onChange={e => updateFilter('type', e.target.value)} className="block w-48 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen font-medium focus:outline-none focus:ring-2 focus:ring-mongodb-green">
          <option value="All">All</option>
          {Object.values(EventType).map(type => <option key={type} value={type}>{type}</option>)}
        </select>
      </div>}

      {presenters && (
        <div>
          <label htmlFor="presenter" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
            Presenter
          </label>
          <select
            id="presenter"
            value={selectedPresenter}
            onChange={(e) => updateFilter('presenter', e.target.value)}
            className="block w-56 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen font-medium focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent transition-shadow cursor-pointer"
          >
            <option value="All">All</option>
            {presenters.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
