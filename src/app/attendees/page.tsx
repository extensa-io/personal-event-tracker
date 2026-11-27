import { AttendeeDirectory } from '@/components/AttendeeDirectory';
import { parseAttendeeSearch } from '@/lib/attendeeSearch';
import { searchAttendeeDirectory } from '@/server/repositories/attendeeDirectoryRepository';

interface PageProps {
  searchParams: Promise<{ q?: string; page?: string }>;
}

export default async function AttendeesPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const rawQuery = (params.q ?? '').slice(0, 200);
  const page = Number.parseInt(params.page ?? '1', 10);
  const parsed = parseAttendeeSearch(rawQuery);
  const result = await searchAttendeeDirectory(parsed, Number.isFinite(page) ? page : 1);
  return <AttendeeDirectory result={result} rawQuery={rawQuery} parsed={parsed} />;
}
