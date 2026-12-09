'use client';
export default function SharedStatsError({ reset }: { reset: () => void }) {
  return <main className="mx-auto max-w-xl px-4 py-12 text-mongodb-evergreen">
    <h1 className="text-2xl font-bold">Statistics temporarily unavailable</h1>
    <p className="mt-3">The report may be awaiting an update. No private diagnostics are displayed.</p>
    <button type="button" onClick={reset} className="mt-4 rounded-lg border px-4 py-2">Try again</button>
  </main>;
}
