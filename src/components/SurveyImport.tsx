'use client';

import { useRef, useState } from 'react';
import type { SurveyExtraction } from '@/lib/survey-prompt';

interface SurveyImportProps {
  eventId: string;
  currentValues: {
    nps: number;
    csat: number;
    betterEquipped: number;
    attendeesTotal: number;
  };
  onApply: (data: SurveyExtraction) => void;
  onAnalyzingChange?: (analyzing: boolean) => void;
}

export function SurveyImport({ eventId, currentValues, onApply, onAnalyzingChange }: SurveyImportProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [extracted, setExtracted] = useState<SurveyExtraction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsAnalyzing(true);
    onAnalyzingChange?.(true);
    setError(null);
    setExtracted(null);

    try {
      const csvContent = await file.text();
      const res = await fetch(`/api/events/${eventId}/import-survey`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvContent }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to analyze survey');
      }

      const data: SurveyExtraction = await res.json();
      setExtracted(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze survey');
    } finally {
      setIsAnalyzing(false);
      onAnalyzingChange?.(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleApply = () => {
    if (extracted) {
      onApply(extracted);
      setExtracted(null);
    }
  };

  const metrics = extracted ? [
    { label: 'NPS', current: currentValues.nps, extracted: extracted.nps },
    { label: 'CSAT %', current: currentValues.csat, extracted: extracted.csat },
    { label: 'Better Equipped %', current: currentValues.betterEquipped, extracted: extracted.betterEquipped },
    { label: 'Total Attendees', current: currentValues.attendeesTotal, extracted: extracted.totalAttendees },
  ] : [];

  return (
    <div className="relative">
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.txt"
        onChange={handleFileSelect}
        className="hidden"
      />

      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={isAnalyzing}
        className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <svg className={`w-4 h-4 ${isAnalyzing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          {isAnalyzing ? (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          )}
        </svg>
        {isAnalyzing ? 'Analyzing survey...' : 'Import Survey'}
      </button>

      {error && (
        <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}

      {extracted && (
        <div className="absolute right-0 top-full mt-2 z-10 w-96 bg-white border border-gray-200 rounded-xl shadow-lg p-4">
          <h4 className="text-sm font-semibold text-mongodb-evergreen mb-3">Extracted Survey Data</h4>

          <div className="space-y-2 mb-3">
            {metrics.map(m => (
              <div key={m.label} className="flex items-center justify-between text-sm">
                <span className="text-mongodb-slate">{m.label}</span>
                <div className="flex items-center gap-2">
                  {m.current ? (
                    <span className="text-gray-400 line-through">{m.current}</span>
                  ) : null}
                  <span className={m.extracted !== null ? 'font-medium text-mongodb-evergreen' : 'text-gray-400'}>
                    {m.extracted !== null ? m.extracted : 'N/A'}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {(extracted.reviews.length > 0 || extracted.insights.length > 0) && (
            <div className="mb-3 space-y-1">
              {extracted.reviews.length > 0 && (
                <span className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                  {extracted.reviews.length} review{extracted.reviews.length !== 1 ? 's' : ''} found
                </span>
              )}
              {extracted.insights.length > 0 && (
                <span className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                  {extracted.insights.length} insight{extracted.insights.length !== 1 ? 's' : ''} found
                </span>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleApply}
              className="flex-1 px-3 py-1.5 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={() => setExtracted(null)}
              className="flex-1 px-3 py-1.5 text-mongodb-slate text-sm hover:text-mongodb-evergreen transition-colors"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
