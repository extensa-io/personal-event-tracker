import Link from 'next/link';
import { ReportForm } from '@/components/ReportForm';

export default function NewReportPage() {
  return (
    <>
      <div className="flex items-center gap-4 mb-8">
        <Link href="/reports" className="text-sm text-mongodb-slate hover:text-mongodb-evergreen transition-colors">
          ← Reports
        </Link>
        <h2 className="text-2xl font-bold text-mongodb-evergreen">New Report</h2>
      </div>
      <ReportForm />
    </>
  );
}
