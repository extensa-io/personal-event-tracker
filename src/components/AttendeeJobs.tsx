'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

interface Job {
  _id: string;
  kind: string;
  state: string;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
  leaseUntil?: string;
  error?: string;
  items: { eventId: string; state: string; attempts: number; error?: string; beforeBadges?: number; result?: { totalBadges: number } }[];
}
async function json(response: Response) {
  let body;
  try { body = await response.json(); } catch { throw new Error(`Server response unavailable (${response.status})`); }
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}
export function AttendeeJobs({ canEdit }: { canEdit: boolean }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string | null>(null);
  const load = useCallback(async () => {
    try { const data = await json(await fetch('/api/attendees/jobs', { cache: 'no-store' })); setJobs(data.jobs); setEnabled(data.enabled); }
    catch (err) { setError(err instanceof Error ? err.message : 'Job status unavailable'); }
  }, []);
  useEffect(() => {
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), 5000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);
  async function run(id?: string, action?: 'retry' | 'cancel') {
    setBusy(true); setError('');
    try {
      if (!id) key.current ??= crypto.randomUUID();
      await json(await fetch(id ? `/api/attendees/jobs/${id}` : '/api/attendees/jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(id ? { action } : { requestKey: key.current }),
      }));
      if (!id) { key.current = null; setConfirm(false); }
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Request failed'); await load(); }
    finally { setBusy(false); }
  }
  return <div className="mt-4 space-y-4">
    <p className="text-sm text-mongodb-slate">Refresh runs on the server. You can close this page and return to check progress. Completion includes event and plan updates.</p>
    {!enabled && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Background refresh is not enabled in this environment.</p>}
    {canEdit && <button disabled={!enabled || busy} onClick={() => setConfirm(true)} className="rounded-lg bg-mongodb-green px-4 py-2 text-mongodb-evergreen disabled:opacity-50">Refresh All Badges</button>}
    {confirm && <div className="rounded-lg border border-amber-300 p-4" role="group" aria-label="Confirm all-event refresh">
      <p>This refreshes badge data for every event and recalculates affected plans. Attendance imports and manual totals are preserved. Published report snapshots are not rewritten.</p>
      <div className="mt-3 flex flex-wrap gap-3"><button disabled={busy} onClick={() => void run()} className="rounded bg-mongodb-green px-3 py-2">Confirm refresh</button><button disabled={busy} onClick={() => { setConfirm(false); key.current = null; }}>Dismiss</button></div>
    </div>}
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-700">{error}</p>}
    <div aria-live="polite" className="space-y-4">
      {!jobs.length && <p className="text-mongodb-slate">No refresh runs yet.</p>}
      {jobs.map(job => {
        const done = job.items.filter(item => ['complete', 'skipped', 'failed', 'cancelled'].includes(item.state)).length;
        const counts = (state: string) => job.items.filter(item => item.state === state).length;
        const terminal = ['complete', 'failed', 'cancelled'].includes(job.state);
        return <article key={job._id} className="min-w-0 rounded-lg border border-gray-200 p-4">
          <h2 className="font-semibold text-mongodb-evergreen">{job.kind === 'badge-refresh' ? 'Badge refresh' : 'History migration'} · {job.state}{job.cancelRequested && !terminal ? ' · cancellation requested' : ''}</h2>
          <p className="mt-1 break-all text-xs text-mongodb-slate">Run {job._id}</p>
          <p className="text-xs text-mongodb-slate">Started {new Date(job.createdAt).toLocaleString()} · Updated {new Date(job.updatedAt).toLocaleString()}{job.finishedAt ? ` · Finished ${new Date(job.finishedAt).toLocaleString()}` : ''}</p>
          <progress className="mt-3 w-full" value={done} max={job.items.length || 1} aria-label="Events processed" />
          <p className="text-sm">{done}/{job.items.length} events · {counts('complete')} completed · {counts('skipped')} skipped (no badge links) · {counts('failed')} failed · {counts('cancelled')} cancelled</p>
          <p className="text-sm">Completed-event badge change: {job.items.filter(item => item.state === 'complete' && item.result).reduce((sum, item) => sum + item.result!.totalBadges - (item.beforeBadges ?? 0), 0)}</p>
          {job.error && <p className="mt-2 text-sm text-red-700">{job.error}</p>}
          {canEdit && job.kind === 'badge-refresh' && <div className="mt-3 flex flex-wrap gap-3">
            {job.state !== 'complete' && job.state !== 'cancelled' && !job.cancelRequested && <button disabled={busy || !!job.leaseUntil && new Date(job.leaseUntil) > new Date()} onClick={() => void run(job._id, 'retry')} className="rounded border px-3 py-1">Retry failures / resume dispatch</button>}
            {!terminal && <button disabled={busy || job.cancelRequested} onClick={() => void run(job._id, 'cancel')} className="rounded border border-red-200 px-3 py-1 text-red-700">Cancel remaining work</button>}
          </div>}
          <details className="mt-3"><summary className="cursor-pointer text-sm">Per-event outcomes</summary><ul className="mt-2 space-y-2">{job.items.map(item => <li key={item.eventId} className="break-words text-sm"><a href={`/events/${item.eventId}`} className="text-mongodb-forest underline">Event {item.eventId}</a> · {item.state} · {item.attempts} attempts{item.error && <span className="block text-red-700">{item.error}</span>}</li>)}</ul></details>
        </article>;
      })}
    </div>
  </div>;
}
