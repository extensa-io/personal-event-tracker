'use client';
export function StatsReportDownloads({ csvHref }: { csvHref: string }) {
  return <div className="flex flex-wrap gap-3 print:hidden">
    <button type="button" onClick={() => window.print()} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm">Print / Save as PDF</button>
    <a href={csvHref} className="rounded-lg bg-mongodb-green px-4 py-2 text-sm font-medium text-mongodb-evergreen">Download CSV</a>
  </div>;
}
