'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface RefreshSummary {
  total: number;
  refreshed: number;
  skipped: number;
  failed: number;
  totalBadges: number;
  failures: { id: string; name: string; error: string }[];
}

// Read a fetch Response as JSON, surfacing status/text instead of the opaque
// "Unexpected end of JSON input" when the body is empty or non-JSON.
async function readJson(res: Response): Promise<RefreshSummary> {
  const text = await res.text();
  let data: (RefreshSummary & { error?: string }) | null = null;
  if (text) {
    try { data = JSON.parse(text); } catch { /* non-JSON body */ }
  }
  if (!res.ok) {
    const serverMsg = data?.error || (text ? text.slice(0, 200) : '');
    throw new Error(serverMsg || `Server error (${res.status} ${res.statusText})`);
  }
  if (data === null) {
    throw new Error(`Empty response from server (${res.status})`);
  }
  return data;
}

type Phase = 'idle' | 'confirm' | 'running' | 'done' | 'error';

export function SettingsMenu() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [summary, setSummary] = useState<RefreshSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isBusy = phase === 'running';

  const reset = () => {
    setPhase('idle');
    setSummary(null);
    setError(null);
  };

  const runRefreshAll = async () => {
    setPhase('running');
    setSummary(null);
    setError(null);
    try {
      const res = await fetch('/api/events/refresh-all-badges', { method: 'POST' });
      const data = await readJson(res);
      setSummary(data);
      setPhase('done');
      // Reflect updated badge counts on the event cards.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh badges');
      setPhase('error');
    }
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => { if (!isBusy) setIsOpen(!isOpen); }}
        disabled={isBusy}
        aria-label="Settings"
        className="inline-flex items-center justify-center w-10 h-10 border border-gray-200 bg-white text-mongodb-forest rounded-lg hover:bg-gray-50 hover:text-mongodb-green transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isBusy ? (
          <svg className="w-5 h-5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        ) : (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        )}
      </button>

      {/* Dropdown menu */}
      {isOpen && (
        <div className="absolute right-0 top-full mt-1 z-20 w-56 bg-white border border-gray-200 rounded-lg shadow-lg py-1">
          <button
            type="button"
            onClick={() => { setIsOpen(false); setPhase('confirm'); }}
            className="w-full text-left px-4 py-2 text-sm text-mongodb-evergreen hover:bg-gray-50 transition-colors flex items-center gap-2"
          >
            <svg className="w-4 h-4 shrink-0 text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refresh ALL Badges
          </button>
        </div>
      )}

      {/* Click outside to close the menu */}
      {isOpen && (
        <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
      )}

      {/* Confirm dialog */}
      {phase === 'confirm' && (
        <div className="absolute right-0 top-full mt-2 z-20 w-80 bg-white border border-gray-200 rounded-xl shadow-lg p-4">
          <h4 className="text-sm font-semibold text-mongodb-evergreen mb-1">Refresh all badges?</h4>
          <p className="text-xs text-mongodb-slate mb-4">
            This re-syncs badge data for every event by querying the skills platform once per event. It may take a while.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={runRefreshAll}
              className="flex-1 px-3 py-1.5 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
            >
              Refresh all
            </button>
            <button
              type="button"
              onClick={reset}
              className="flex-1 px-3 py-1.5 text-mongodb-slate text-sm hover:text-mongodb-evergreen transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Running toast */}
      {phase === 'running' && (
        <div className="absolute right-0 top-full mt-2 z-20 w-80 bg-white border border-gray-200 rounded-xl shadow-lg p-4">
          <div className="flex items-center gap-3 text-sm text-mongodb-evergreen">
            <svg className="w-5 h-5 animate-spin text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refreshing all badges…
          </div>
        </div>
      )}

      {/* Summary toast */}
      {phase === 'done' && summary && (
        <div className="absolute right-0 top-full mt-2 z-20 w-80 bg-white border border-gray-200 rounded-xl shadow-lg p-4">
          <h4 className="text-sm font-semibold text-mongodb-evergreen mb-3">Badge refresh complete</h4>
          <div className="space-y-2 mb-3 text-sm">
            <div className="flex justify-between">
              <span className="text-mongodb-slate">Refreshed</span>
              <span className="font-semibold text-mongodb-evergreen">{summary.refreshed}</span>
            </div>
            {summary.skipped > 0 && (
              <div className="flex justify-between">
                <span className="text-mongodb-slate">Skipped (no badge links)</span>
                <span className="font-medium text-gray-400">{summary.skipped}</span>
              </div>
            )}
            {summary.failed > 0 && (
              <div className="flex justify-between">
                <span className="text-mongodb-slate">Failed</span>
                <span className="font-medium text-red-600">{summary.failed}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 border-t border-gray-200 mt-1">
              <span className="text-mongodb-slate">Total badges</span>
              <span className="font-medium text-mongodb-evergreen">{summary.totalBadges}</span>
            </div>
          </div>

          {summary.failures.length > 0 && (
            <div className="mb-3 max-h-40 overflow-y-auto space-y-1.5">
              {summary.failures.map((f) => (
                <div key={f.id} className="p-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  <span className="font-medium">{f.name}</span>: {f.error}
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={reset}
            className="w-full px-3 py-1.5 text-mongodb-slate text-sm hover:text-mongodb-evergreen transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error toast */}
      {phase === 'error' && error && (
        <div className="absolute right-0 top-full mt-2 z-20 w-80 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
          <button type="button" onClick={reset} className="ml-2 text-red-500 hover:text-red-700">&times;</button>
        </div>
      )}
    </div>
  );
}
