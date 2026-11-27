'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function AttendeeSearchForm({ query, initialMode, searchApplied = false }: { query: string; initialMode?: string; searchApplied?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(query);
  const [mode, setMode] = useState<'intent' | 'literal'>(initialMode === 'literal' ? 'literal' : 'intent');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  return <form className="space-y-3" onSubmit={async event => {
    event.preventDefault();
    setMessage('');
    const q = value.trim();
    if (!q || mode === 'literal') {
      router.push(q ? `/attendees?${new URLSearchParams({ q, mode: 'literal' })}` : '/attendees');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/attendees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }) });
      const result = await response.json();
      if (result.status === 'clarify') setMessage(result.question);
      else if (!response.ok) setMessage(result.error || 'Search could not be interpreted. Please retry.');
      else router.push(`/attendees?${new URLSearchParams({ q, spec: JSON.stringify(result.specification) })}`);
    } catch { setMessage('Search is unavailable. Please retry or select literal profile search.'); }
    finally { setBusy(false); }
  }}>
    <label htmlFor="attendee-search" className="sr-only">Search attendees</label>
    <div className="flex flex-wrap items-center gap-2">
      <input id="attendee-search" name="q" type="text" value={value} onChange={event => setValue(event.target.value)} maxLength={200}
        placeholder="Describe who you’re looking for, e.g. junior engineers at Manulife"
        className="min-w-0 basis-40 flex-1 rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm text-mongodb-evergreen shadow-sm focus:border-mongodb-forest focus:outline-none focus:ring-2 focus:ring-mongodb-green/40" />
      <select aria-label="Search mode" title="Search mode" value={mode} onChange={event => setMode(event.target.value as 'intent' | 'literal')} className="rounded-lg border border-gray-300 bg-white px-2 py-3 text-sm text-mongodb-evergreen">
        <option value="intent">Semantic</option><option value="literal">Literal</option>
      </select>
      <button disabled={busy} type="submit" className="rounded-lg bg-mongodb-green px-5 py-3 font-medium text-mongodb-evergreen hover:bg-mongodb-green/90 disabled:opacity-50">{busy ? 'Interpreting…' : 'Search'}</button>
      <button type="button" disabled={!searchApplied || busy} onClick={() => {
        setValue('');
        setMessage('');
        router.push('/attendees');
      }} className="ml-2 rounded-lg border border-red-200 bg-red-50 px-5 py-3 font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40">Clear</button>
    </div>
    {message && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}
  </form>;
}
