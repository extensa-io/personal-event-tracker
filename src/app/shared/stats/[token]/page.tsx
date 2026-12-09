import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { findStatsShare } from '@/lib/statsSharing';
import { StatsContent } from '@/components/StatsContent';
import { StatsReportDownloads } from '@/components/StatsReportDownloads';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Shared event statistics', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function SharedStatsPage({ params }: { params: Promise<{ token: string }> }) {
  const share = await findStatsShare((await params).token);
  if (!share) notFound();
  return <main className="mx-auto max-w-7xl bg-mongodb-mist px-4 py-8 sm:px-8">
    <style>{`@media print { body { background: white!important; } main { max-width: none!important; padding: 0!important; } table { font-size: 10pt; } tr { break-inside: avoid; } }`}</style>
    <header className="mb-6 space-y-3">
      <h1 className="text-2xl font-bold text-mongodb-evergreen">Event statistics</h1>
      <p className="text-mongodb-slate">{share.fy} · {share.quarter} · {share.presenter}</p>
      <p className="text-sm text-mongodb-slate">Live report · Updated at {new Date().toISOString()}. Downloads are dated copies; this link updates as event data changes.</p>
      <StatsReportDownloads csvHref={`/api/shared/stats/${share.token}`} />
    </header>
    <StatsContent fy={share.fy} quarter={share.quarter} presenter={share.presenter} />
  </main>;
}
