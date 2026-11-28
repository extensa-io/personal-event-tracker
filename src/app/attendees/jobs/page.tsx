import Link from 'next/link';
import { auth } from '@/auth';
import { canCreateContent } from '@/lib/client/permissions';
import { AttendeeJobs } from '@/components/AttendeeJobs';
export default async function AttendeeJobsPage() {
  const session = await auth();
  return <section className="rounded-xl bg-white p-6"><Link href="/attendees" className="text-sm text-mongodb-forest underline">← Attendees</Link><h1 className="mt-4 text-2xl font-bold text-mongodb-evergreen">Jobs</h1><AttendeeJobs canEdit={canCreateContent(session?.user?.role)} /></section>;
}
