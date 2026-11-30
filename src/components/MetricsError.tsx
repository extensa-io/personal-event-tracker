'use client';

import Link from 'next/link';

/** Do not render raw server/provider errors: they may contain private evidence. */
export default function MetricsError({ retry }: { error: unknown; retry: () => void }) {
  return <section role="alert" className="mx-auto max-w-2xl p-6 space-y-4">
    <h2 className="text-xl font-semibold text-mongodb-evergreen">Data temporarily unavailable</h2>
    <p className="text-mongodb-slate">We could not load a complete, current result. Refresh or review affected events before using these metrics. No partial totals are shown.</p>
    <div className="flex flex-wrap gap-4">
      <button type="button" onClick={retry} className="rounded bg-mongodb-evergreen px-4 py-2 text-white">Try again</button>
      <Link href="/attendees/jobs" className="underline text-mongodb-forest">Refresh jobs</Link>
      <Link href="/attendees/reviews" className="underline text-mongodb-forest">Review identities</Link>
    </div>
  </section>;
}
