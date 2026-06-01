import Link from 'next/link';
import { notFound } from 'next/navigation';
import { findReportById } from '@/server/repositories/reportRepository';
import { ReportForm } from '@/components/ReportForm';
import { getDb } from '@/lib/db';
import { IEnablementPlan } from '@/server/models/enablementPlan';
import { IEvent } from '@/server/models/event';
import { PickerPlan, PickerEvent } from '@/components/ScopePicker';

type PageParams = { params: Promise<{ slug: string }> };

export default async function EditReportPage({ params }: PageParams) {
  const { slug } = await params;
  const report = await findReportById(slug);
  if (!report) notFound();

  const db = await getDb();
  const [rawPlans, rawEvents] = await Promise.all([
    db.collection<IEnablementPlan>('enablementPlans').find().sort({ createdAt: -1 }).toArray(),
    db.collection<IEvent>('events').find({}, { projection: { name: 1, period: 1, location: 1 } }).sort({ 'period.date': -1 }).toArray(),
  ]);

  const plans: PickerPlan[] = rawPlans.map(p => ({
    _id: p._id.toString(),
    name: p.name,
    eventIds: p.eventIds.map(id => id.toString()),
  }));
  const events: PickerEvent[] = rawEvents.map(e => ({
    _id: e._id.toString(),
    name: e.name,
    period: { date: e.period.date, fiscalYear: e.period.fiscalYear, quarter: e.period.quarter },
    location: { virtual: e.location.virtual, city: e.location.city, country: e.location.country },
  }));
  const fiscalYears = [...new Set(events.map(e => e.period.fiscalYear).filter(Boolean))].sort().reverse();

  return (
    <>
      <div className="flex items-center gap-4 mb-8">
        <Link href="/reports" className="text-sm text-mongodb-slate hover:text-mongodb-evergreen transition-colors">
          ← Reports
        </Link>
        <h2 className="text-2xl font-bold text-mongodb-evergreen">{report.title}</h2>
      </div>
      <ReportForm
        report={JSON.parse(JSON.stringify(report))}
        plans={plans}
        events={events}
        fiscalYears={fiscalYears}
      />
    </>
  );
}
