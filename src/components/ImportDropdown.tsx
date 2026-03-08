'use client';

import { useRef, useState } from 'react';
import type { SurveyExtraction } from '@/lib/survey-prompt';
import type { IZoomStats } from '@/server/models/event';

interface ImportDropdownProps {
  eventId: string;
  currentValues: {
    nps: number;
    csat: number;
    betterEquipped: number;
  };
  onSurveyApply: (data: SurveyExtraction) => void;
  onAttendeesImported: (result: { premium: number; meaningful: number; low: number; registered: number; zoomStats?: IZoomStats }) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function ImportDropdown({
  eventId,
  currentValues,
  onSurveyApply,
  onAttendeesImported,
  onBusyChange,
}: ImportDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [surveyResult, setSurveyResult] = useState<SurveyExtraction | null>(null);
  const [attendeeResult, setAttendeeResult] = useState<{ premium: number; meaningful: number; low: number; registered: number } | null>(null);
  const surveyFileRef = useRef<HTMLInputElement>(null);
  const attendeeFileRef = useRef<HTMLInputElement>(null);

  const setBusyState = (busy: boolean, label = '') => {
    setIsBusy(busy);
    setBusyLabel(label);
    onBusyChange?.(busy);
  };

  const handleSurveyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsOpen(false);
    setBusyState(true, 'Analyzing survey...');
    setError(null);
    setSurveyResult(null);
    setAttendeeResult(null);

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
      setSurveyResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze survey');
    } finally {
      setBusyState(false);
      if (surveyFileRef.current) surveyFileRef.current.value = '';
    }
  };

  const handleAttendeeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsOpen(false);
    setBusyState(true, 'Importing attendees...');
    setError(null);
    setSurveyResult(null);
    setAttendeeResult(null);

    try {
      const csvContent = await file.text();
      const res = await fetch(`/api/events/${eventId}/import-attendees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvContent }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to import attendees');
      }
      const data = await res.json();
      setAttendeeResult({ premium: data.premium, meaningful: data.meaningful, low: data.low, registered: data.registered });
      onAttendeesImported({ premium: data.premium, meaningful: data.meaningful, low: data.low, registered: data.registered, zoomStats: data.zoomStats });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import attendees');
    } finally {
      setBusyState(false);
      if (attendeeFileRef.current) attendeeFileRef.current.value = '';
    }
  };

  const applySurvey = () => {
    if (surveyResult) {
      onSurveyApply(surveyResult);
      setSurveyResult(null);
    }
  };

  const metrics = surveyResult ? [
    { label: 'NPS', current: currentValues.nps, extracted: surveyResult.nps },
    { label: 'CSAT %', current: currentValues.csat, extracted: surveyResult.csat },
    { label: 'Better Equipped %', current: currentValues.betterEquipped, extracted: surveyResult.betterEquipped },
  ] : [];

  return (
    <div className="relative">
      <input ref={surveyFileRef} type="file" accept=".csv,.txt" onChange={handleSurveyFile} className="hidden" />
      <input ref={attendeeFileRef} type="file" accept=".csv,.txt" onChange={handleAttendeeFile} className="hidden" />

      <button
        type="button"
        onClick={() => !isBusy && setIsOpen(!isOpen)}
        disabled={isBusy}
        className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <svg className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          {isBusy ? (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          )}
        </svg>
        {isBusy ? busyLabel : 'Import...'}
        {!isBusy && (
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>

      {/* Dropdown menu */}
      {isOpen && (
        <div className="absolute right-0 top-full mt-1 z-20 w-48 bg-white border border-gray-200 rounded-lg shadow-lg py-1">
          <button
            type="button"
            onClick={() => { setIsOpen(false); surveyFileRef.current?.click(); }}
            className="w-full text-left px-4 py-2 text-sm text-mongodb-evergreen hover:bg-gray-50 transition-colors"
          >
            Import Survey
          </button>
          <button
            type="button"
            onClick={() => { setIsOpen(false); attendeeFileRef.current?.click(); }}
            className="w-full text-left px-4 py-2 text-sm text-mongodb-evergreen hover:bg-gray-50 transition-colors"
          >
            Import Attendees
          </button>
        </div>
      )}

      {/* Click outside to close */}
      {isOpen && (
        <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
      )}

      {/* Error */}
      {error && (
        <div className="absolute right-0 top-full mt-2 z-10 w-80 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
          <button type="button" onClick={() => setError(null)} className="ml-2 text-red-500 hover:text-red-700">&times;</button>
        </div>
      )}

      {/* Survey preview */}
      {surveyResult && (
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

          {(surveyResult.reviews.length > 0 || surveyResult.insights.length > 0) && (
            <div className="mb-3 space-y-1">
              {surveyResult.reviews.length > 0 && (
                <span className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                  {surveyResult.reviews.length} review{surveyResult.reviews.length !== 1 ? 's' : ''} found
                </span>
              )}
              {surveyResult.insights.length > 0 && (
                <span className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                  {surveyResult.insights.length} insight{surveyResult.insights.length !== 1 ? 's' : ''} found
                </span>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={applySurvey}
              className="flex-1 px-3 py-1.5 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={() => setSurveyResult(null)}
              className="flex-1 px-3 py-1.5 text-mongodb-slate text-sm hover:text-mongodb-evergreen transition-colors"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Attendee result */}
      {attendeeResult && (
        <div className="absolute right-0 top-full mt-2 z-10 w-72 bg-white border border-gray-200 rounded-xl shadow-lg p-4">
          <h4 className="text-sm font-semibold text-mongodb-evergreen mb-3">Attendees Imported</h4>
          <div className="space-y-2 mb-3 text-sm">
            <div className="flex justify-between">
              <span className="text-mongodb-slate">Premium</span>
              <span className="font-medium text-mongodb-evergreen">{attendeeResult.premium}</span>
            </div>
            {attendeeResult.meaningful > 0 && (
              <div className="flex justify-between">
                <span className="text-mongodb-slate">Meaningful</span>
                <span className="font-medium text-mongodb-evergreen">{attendeeResult.meaningful}</span>
              </div>
            )}
            {attendeeResult.low > 0 && (
              <div className="flex justify-between">
                <span className="text-mongodb-slate">Low engagement</span>
                <span className="font-medium text-mongodb-evergreen">{attendeeResult.low}</span>
              </div>
            )}
            {attendeeResult.registered > 0 && (
              <div className="flex justify-between">
                <span className="text-mongodb-slate">No-show</span>
                <span className="font-medium text-gray-400">{attendeeResult.registered}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAttendeeResult(null)}
            className="w-full px-3 py-1.5 text-mongodb-slate text-sm hover:text-mongodb-evergreen transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
