import Link from 'next/link';
import { notFound } from 'next/navigation';
import { findReportById } from '@/server/repositories/reportRepository';
import { ReportForm } from '@/components/ReportForm';

type PageParams = { params: Promise<{ id: string }> };

export default async function EditReportPage({ params }: PageParams) {
  const { id } = await params;
  const report = await findReportById(id);
  if (!report) notFound();

  return (
    <>
      <div className="flex items-center gap-4 mb-8">
        <Link href="/reports" className="text-sm text-mongodb-slate hover:text-mongodb-evergreen transition-colors">
          ← Reports
        </Link>
        <h2 className="text-2xl font-bold text-mongodb-evergreen">{report.title}</h2>
      </div>
      <ReportForm report={JSON.parse(JSON.stringify(report))} />
    </>
  );
}
