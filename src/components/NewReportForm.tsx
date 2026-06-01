'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ScopePicker, PickerPlan, PickerEvent, ScopeValue, scopeIsSubmittable } from '@/components/ScopePicker';
import { PresenterSelect } from '@/components/PresenterSelect';

interface NewReportFormProps {
  plans: PickerPlan[];
  events: PickerEvent[];
  fiscalYears: string[];
}

export function NewReportForm({ plans, events, fiscalYears }: NewReportFormProps) {
  const router = useRouter();
  const [scope, setScope] = useState<ScopeValue | null>(null);
  const [presenter, setPresenter] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!scope) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/reports/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, ...(presenter ? { presenter } : {}) }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? 'Failed to generate report');
      }
      const created = await res.json();
      router.push(`/reports/${created._id}/edit`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <ScopePicker
        plans={plans}
        events={events}
        fiscalYears={fiscalYears}
        onChange={setScope}
      />
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <PresenterSelect value={presenter} onChange={setPresenter} />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="button"
        onClick={handleGenerate}
        disabled={!scopeIsSubmittable(scope) || isSubmitting}
        className="w-full px-5 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting ? 'Generating report... (may take up to a minute)' : 'Generate report'}
      </button>
    </div>
  );
}
