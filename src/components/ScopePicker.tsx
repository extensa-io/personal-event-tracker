'use client';

import { useMemo, useState } from 'react';

export type PickerPlan = {
  _id: string;
  name: string;
  eventIds: string[];
};

export type PickerEvent = {
  _id: string;
  name: string;
  period: { date: string; fiscalYear: string; quarter: string };
  location: { virtual: boolean; city: string; country: string };
};

interface ScopePickerProps {
  plans: PickerPlan[];
  events: PickerEvent[];
  fiscalYears: string[];
  initialMode?: 'custom' | 'period';
  initialPlanIds?: string[];
  initialEventIds?: string[];
  initialFiscalYear?: string;
  initialQuarter?: string;
  onChange: (scope: ScopeValue) => void;
}

export type ScopeValue =
  | { type: 'custom'; planIds: string[]; eventIds: string[] }
  | { type: 'period'; fiscalYear: string; quarter?: string };

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];

export function ScopePicker({
  plans,
  events,
  fiscalYears,
  initialMode = 'period',
  initialPlanIds = [],
  initialEventIds = [],
  initialFiscalYear = '',
  initialQuarter = '',
  onChange,
}: ScopePickerProps) {
  const [mode, setMode] = useState<'custom' | 'period'>(initialMode);
  const [planIds, setPlanIds] = useState<Set<string>>(new Set(initialPlanIds));
  const [eventIds, setEventIds] = useState<Set<string>>(new Set(initialEventIds));
  const [fiscalYear, setFiscalYear] = useState(initialFiscalYear || fiscalYears[0] || '');
  const [quarter, setQuarter] = useState(initialQuarter);

  const standaloneEvents = useMemo(() => {
    const consumed = new Set<string>();
    for (const p of plans) {
      if (planIds.has(p._id)) p.eventIds.forEach(id => consumed.add(id));
    }
    return events.filter(e => !consumed.has(e._id));
  }, [plans, events, planIds]);

  const togglePlan = (id: string) => {
    const next = new Set(planIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    setPlanIds(next);
    notify({ mode, planIds: next, eventIds, fiscalYear, quarter });
  };
  const toggleEvent = (id: string) => {
    const next = new Set(eventIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    setEventIds(next);
    notify({ mode, planIds, eventIds: next, fiscalYear, quarter });
  };

  function notify(state: { mode: 'custom' | 'period'; planIds: Set<string>; eventIds: Set<string>; fiscalYear: string; quarter: string }) {
    if (state.mode === 'custom') {
      onChange({ type: 'custom', planIds: [...state.planIds], eventIds: [...state.eventIds] });
    } else {
      onChange({ type: 'period', fiscalYear: state.fiscalYear, ...(state.quarter ? { quarter: state.quarter } : {}) });
    }
  }

  return (
    <div className="space-y-6">
      {/* Mode selector */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => { setMode('period'); notify({ mode: 'period', planIds, eventIds, fiscalYear, quarter }); }}
          className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === 'period'
              ? 'bg-mongodb-evergreen text-white'
              : 'bg-white text-mongodb-evergreen border border-gray-200 hover:border-mongodb-green'
          }`}
        >
          Fiscal period
        </button>
        <button
          type="button"
          onClick={() => { setMode('custom'); notify({ mode: 'custom', planIds, eventIds, fiscalYear, quarter }); }}
          className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === 'custom'
              ? 'bg-mongodb-evergreen text-white'
              : 'bg-white text-mongodb-evergreen border border-gray-200 hover:border-mongodb-green'
          }`}
        >
          Custom selection
        </button>
      </div>

      {mode === 'period' ? (
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">Fiscal Year</label>
            <select
              value={fiscalYear}
              onChange={e => { setFiscalYear(e.target.value); notify({ mode, planIds, eventIds, fiscalYear: e.target.value, quarter }); }}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
            >
              {fiscalYears.length === 0 && <option value="">(none)</option>}
              {fiscalYears.map(fy => <option key={fy} value={fy}>{fy}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">Quarter (optional)</label>
            <select
              value={quarter}
              onChange={e => { setQuarter(e.target.value); notify({ mode, planIds, eventIds, fiscalYear, quarter: e.target.value }); }}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
            >
              <option value="">All quarters</option>
              {QUARTERS.map(q => <option key={q} value={q}>{q}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <h3 className="text-sm font-semibold text-mongodb-evergreen mb-3">Plans</h3>
            {plans.length === 0 ? (
              <p className="text-sm text-mongodb-slate">No plans available.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {plans.map(p => (
                  <label key={p._id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-mongodb-mist cursor-pointer">
                    <input type="checkbox" checked={planIds.has(p._id)} onChange={() => togglePlan(p._id)} className="rounded" />
                    <span className="text-sm text-mongodb-evergreen flex-1">{p.name}</span>
                    <span className="text-xs text-mongodb-slate">{p.eventIds.length} event{p.eventIds.length !== 1 ? 's' : ''}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <h3 className="text-sm font-semibold text-mongodb-evergreen mb-1">Standalone events</h3>
            <p className="text-xs text-mongodb-slate mb-3">Events not already covered by your selected plans.</p>
            {standaloneEvents.length === 0 ? (
              <p className="text-sm text-mongodb-slate">No events available.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {standaloneEvents.map(e => (
                  <label key={e._id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-mongodb-mist cursor-pointer">
                    <input type="checkbox" checked={eventIds.has(e._id)} onChange={() => toggleEvent(e._id)} className="rounded" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-mongodb-evergreen truncate">{e.name}</p>
                      <p className="text-xs text-mongodb-slate">
                        {e.period.date} · {e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`}
                      </p>
                    </div>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
}

export function scopeIsSubmittable(scope: ScopeValue | null): boolean {
  if (!scope) return false;
  if (scope.type === 'custom') return scope.planIds.length + scope.eventIds.length > 0;
  return scope.fiscalYear.trim().length > 0;
}
