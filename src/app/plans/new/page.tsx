import Link from 'next/link';
import { getUnassignedEvents } from '@/lib/plans';
import { CreatePlanForm } from '@/components/CreatePlanForm';

export default async function NewPlanPage() {
  const events = await getUnassignedEvents();

  const eventOptions = events.map(e => ({
    _id: e._id.toString(),
    name: e.name,
    status: e.status,
    period: e.period,
    location: { virtual: e.location.virtual, city: e.location.city, country: e.location.country },
  }));

  return (
    <div className="max-w-3xl">
      <div className="mb-8">
        <Link href="/plans" className="text-sm text-mongodb-slate hover:text-mongodb-forest transition-colors">
          &larr; Back to plans
        </Link>
        <h2 className="text-2xl font-bold text-mongodb-evergreen mt-2">Create Enablement Plan</h2>
      </div>
      <CreatePlanForm events={eventOptions} />
    </div>
  );
}
