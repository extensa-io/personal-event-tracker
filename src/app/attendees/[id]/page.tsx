import { notFound } from 'next/navigation';
import { getAttendeeProfile } from '@/server/repositories/attendeeDirectoryRepository';
import { AttendeeProfile } from '@/components/AttendeeProfile';

export default async function AttendeeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const profile = await getAttendeeProfile(id);
  if (!profile) notFound();
  return <AttendeeProfile attendee={profile.attendee} history={profile.history} />;
}
