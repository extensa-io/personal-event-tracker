import Link from 'next/link';
import { auth } from '@/auth';
import { findAllReports } from '@/server/repositories/reportRepository';
import { canCreateContent } from '@/lib/client/permissions';
import { WithId } from 'mongodb';
import { IReport } from '@/server/models/report';

function scopeSummary(report: WithId<IReport>): string | null {
  if (!report.scope) return null;
  if (report.scope.type === 'period') {
    return [report.scope.fiscalYear, report.scope.quarter].filter(Boolean).join(' ');
  }
  const parts: string[] = [];
  if (report.scope.planIds.length > 0) parts.push(`${report.scope.planIds.length} plan${report.scope.planIds.length !== 1 ? 's' : ''}`);
  if (report.scope.eventIds.length > 0) parts.push(`${report.scope.eventIds.length} event${report.scope.eventIds.length !== 1 ? 's' : ''}`);
  return parts.join(' + ') || 'custom';
}

function ReportCard({ report, canEdit }: { report: WithId<IReport>; canEdit: boolean }) {
  const periodLabel = report.period.label ?? [report.period.fiscalYear, report.period.quarter].filter(Boolean).join(' ');
  const scope = scopeSummary(report);

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3 mb-1">
            {report.status === 'published' ? (
              <Link
                href={`/reports/${report.slug}`}
                target="_blank"
                className="text-base font-semibold text-mongodb-evergreen hover:underline truncate"
              >
                {report.title}
              </Link>
            ) : (
              <h3 className="text-base font-semibold text-mongodb-evergreen truncate">{report.title}</h3>
            )}
            <span className={`shrink-0 px-2 py-0.5 text-xs font-medium rounded-full ${
              report.status === 'published'
                ? 'bg-green-100 text-green-700'
                : 'bg-amber-100 text-amber-700'
            }`}>
              {report.status}
            </span>
          </div>
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <p className="text-xs text-mongodb-slate">{periodLabel}</p>
            {scope && (
              <span className="text-xs px-2 py-0.5 bg-mongodb-mint text-mongodb-forest rounded-full">{scope}</span>
            )}
            {report.presenter && (
              <span className="text-xs px-2 py-0.5 bg-mongodb-evergreen text-white rounded-full">{report.presenter}</span>
            )}
          </div>
          <p className="text-sm text-gray-600 line-clamp-2">{report.teaser}</p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2 shrink-0">
            {report.status === 'published' && (
              <Link
                href={`/reports/${report.slug}`}
                target="_blank"
                className="px-3 py-1.5 text-sm text-mongodb-slate hover:text-mongodb-evergreen border border-gray-200 rounded-lg transition-colors"
              >
                View
              </Link>
            )}
            <Link
              href={`/reports/${report._id}/edit`}
              className="px-3 py-1.5 text-sm bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
            >
              Edit
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default async function ReportsPage() {
  const session = await auth();
  const canEdit = canCreateContent(session?.user?.role);
  const allReports = await findAllReports();
  const reports = canEdit ? allReports : allReports.filter(r => r.status === 'published');

  return (
    <>
      <div className="flex items-center justify-between mb-8">
        <h2 className="text-2xl font-bold text-mongodb-evergreen">Reports</h2>
        {canCreateContent(session?.user?.role) && (
          <Link
            href="/reports/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            New Report
          </Link>
        )}
      </div>

      {reports.length === 0 ? (
        <div className="text-center py-16">
          <div className="w-16 h-16 mx-auto mb-4 bg-mongodb-mint rounded-full flex items-center justify-center">
            <svg className="w-8 h-8 text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <p className="text-mongodb-slate">No reports yet.</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {reports.map(report => (
            <ReportCard key={report._id.toString()} report={report} canEdit={canEdit} />
          ))}
        </div>
      )}
    </>
  );
}
