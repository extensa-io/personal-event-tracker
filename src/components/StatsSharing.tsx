'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StatsReportDownloads } from './StatsReportDownloads';
interface ShareLink { token: string; fy: string; quarter: string; presenter: string }
export function StatsSharing({ fy, quarter, presenter, heading }: { fy: string; quarter: string; presenter: string; heading?: ReactNode }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [path, setPath] = useState(''), [notice, setNotice] = useState('');
  const scopeKey = JSON.stringify([fy, quarter, presenter]);
  const currentScope = useRef(scopeKey);
  useEffect(() => { currentScope.current = scopeKey; }, [scopeKey]);
  const [stateScope, setStateScope] = useState(scopeKey);
  if (stateScope !== scopeKey) {
    setStateScope(scopeKey);
    setOpen(false); setPath(''); setNotice(''); setBusy(false);
  }
  const [links, setLinks] = useState<ShareLink[]>([]);
  const filters = new URLSearchParams({ fy, quarter, presenter }).toString();
  async function loadLinks() {
    const response = await fetch('/api/stats/shares', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load your public links');
    setLinks(await response.json());
  }
  async function create(copy: boolean) {
    const requestedScope = scopeKey;
    setBusy(true); setNotice('');
    try {
      const response = await fetch('/api/stats/shares', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fy, quarter, presenter }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to create link');
      if (currentScope.current !== requestedScope) return;
      setPath(result.path);
      if (copy) { await navigator.clipboard.writeText(new URL(result.path, location.origin).href); setNotice('Public link copied.'); }
      await loadLinks();
    } catch (error) { if (currentScope.current === requestedScope) setNotice(error instanceof Error ? error.message : 'Unable to share'); }
    finally { if (currentScope.current === requestedScope) setBusy(false); }
  }
  async function revoke(token: string) {
    setBusy(true); setNotice('');
    try {
      const response = await fetch('/api/stats/shares', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
      if (!response.ok) throw new Error('Unable to revoke link');
      if (path.endsWith(token)) setPath('');
      await loadLinks(); setNotice('Link revoked. Existing downloads are not recalled.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to revoke'); }
    finally { setBusy(false); }
  }
  return <div className="mb-8">
    <div className="flex items-start justify-between gap-3">
      {heading && <div className="min-w-0">{heading}</div>}
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void loadLinks().catch(error => setNotice(error.message)); }} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-mongodb-green px-3 sm:px-4 py-2 text-sm font-medium text-mongodb-evergreen hover:bg-mongodb-green/90 print:hidden">
        <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" /></svg>
        <span className="whitespace-nowrap">Export (public)</span>
      </button>
    </div>
    {open && <section aria-label="Share statistics" className="mt-3 space-y-4 rounded-xl border border-gray-200 bg-white p-5 print:hidden">
      <p className="text-sm text-mongodb-slate">Share {fy} · {quarter} · {presenter}. Anyone with the link can see live aggregate statistics, without signing in. Filters are fixed; you can revoke the link.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => create(true)} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50">Copy public link</button>
        <button type="button" disabled={busy} onClick={() => create(false)} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50">Create / retrieve public report</button>
        {path && <a href={path} target="_blank" rel="noopener noreferrer" className="px-4 py-2 text-sm underline">Open public report</a>}
      </div>
      <StatsReportDownloads csvHref={`/api/stats/export?${filters}`} />
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {!!links.length && <div className="space-y-2"><h2 className="text-sm font-semibold">Your active public links</h2>{links.map(link => <div key={link.token} className="flex flex-wrap items-center gap-3 text-sm">
        <a href={`/shared/stats/${link.token}`} target="_blank" rel="noopener noreferrer" className="underline">{link.fy} · {link.quarter} · {link.presenter}</a>
        <button type="button" disabled={busy} onClick={() => revoke(link.token)} className="text-red-700 underline">Revoke link</button>
      </div>)}</div>}
    </section>}
  </div>;
}
