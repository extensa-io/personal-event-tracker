import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { AttendeeReviews } from '@/components/AttendeeReviews';
import { listAttendeeReviews } from '@/server/repositories/attendeeReviewRepository';
import { UserRole } from '@/server/models/user';

export default async function AttendeeReviewsPage({ searchParams }: { searchParams: Promise<{ page?: string; eventId?: string }> }) {
  const session = await auth();
  if (!session?.user) redirect('/auth/signin');
  const params = await searchParams;
  const page = Number(params.page ?? 1);
  const result = await listAttendeeReviews(page, params.eventId, 'duplicates');
  if (params.eventId && result.total === 0) redirect(`/events/${params.eventId}`);
  // Clearing a later page can leave matches on earlier pages. Don't exit
  // review until the full event queue is empty.
  if (params.eventId && result.rows.length === 0 && page > 1) {
    redirect(`/attendees/reviews?eventId=${params.eventId}`);
  }
  return <AttendeeReviews {...result} eventId={params.eventId} canEdit={session.user.role !== UserRole.Viewer} isAdmin={session.user.role === UserRole.Admin} />;
}
