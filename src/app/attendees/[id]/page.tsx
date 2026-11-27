import { notFound } from 'next/navigation';
import { getAttendeeProfile } from '@/server/repositories/attendeeDirectoryRepository';
import { AttendeeProfile } from '@/components/AttendeeProfile';
import { attendeeReturnHref } from '@/lib/attendeeNavigation';

export default async function AttendeeDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ returnTo?: string }> }) {
  const { id } = await params;
  const profile = await getAttendeeProfile(id);
  if (!profile) notFound();
  return <AttendeeProfile backHref={attendeeReturnHref((await searchParams).returnTo)} attendee={profile.attendee} history={profile.history} mergedFrom={profile.attendee._id.toString() !== id ? id : undefined} />;
}
