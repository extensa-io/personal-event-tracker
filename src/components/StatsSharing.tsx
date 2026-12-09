'use client';
import { useState } from 'react';
import { StatsReportDownloads } from './StatsReportDownloads';
interface ShareLink { token: string; fy: string; quarter: string; presenter: string }
export function StatsSharing({ fy, quarter, presenter }: { fy: string; quarter: string; presenter: string }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [path, setPath] = useState(''), [notice, setNotice] = useState('');
  const [links, setLinks] = useState<ShareLink[]>([]);
  const filters = new URLSearchParams({ fy, quarter, presenter }).toString();
  async function loadLinks() {
    const response = await fetch('/api/stats/shares', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load your public links');
    setLinks(await response.json());
  }
  async function create(copy: boolean) {
    setBusy(true); setNotice('');
    try {
      const response = await fetch('/api/stats/shares', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fy, quarter, presenter }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to create link');
      setPath(result.path);
      if (copy) { await navigator.clipboard.writeText(new URL(result.path, location.origin).href); setNotice('Public link copied.'); }
      await loadLinks();
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to share'); }
    finally { setBusy(false); }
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
  return <div className="mb-6 print:hidden">
    <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void loadLinks().catch(error => setNotice(error.message)); }} className="rounded-lg bg-mongodb-green px-4 py-2 font-medium text-mongodb-evergreen">Share / Export</button>
    {open && <section aria-label="Share statistics" className="mt-3 space-y-4 rounded-xl border border-gray-200 bg-white p-5">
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
