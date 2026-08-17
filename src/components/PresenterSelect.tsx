'use client';

import { useEffect, useState } from 'react';

interface PresenterSelectProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}

export function PresenterSelect({ value, onChange, label = 'Presenter filter (optional)' }: PresenterSelectProps) {
  const [presenters, setPresenters] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/presenters')
      .then(r => (r.ok ? r.json() : []))
      .then((list: { name: string }[]) => setPresenters(list.map(p => p.name)))
      .catch(() => setPresenters([]));
  }, []);

  return (
    <div>
      <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">{label}</label>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
      >
        <option value="">All presenters</option>
        {presenters.map(p => <option key={p} value={p}>{p}</option>)}
      </select>
      {value && (
        <p className="text-xs text-mongodb-slate mt-1">Only events where {value} presented at least one session. Badge counts scoped to their sessions only.</p>
      )}
    </div>
  );
}
