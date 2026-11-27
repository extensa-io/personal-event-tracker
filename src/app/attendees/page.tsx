import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { AttendeeDirectory } from '@/components/AttendeeDirectory';
import { parseAttendeeSearch, validateSearchSpecification } from '@/lib/attendeeSearch';
import { searchAttendeeDirectory } from '@/server/repositories/attendeeDirectoryRepository';

interface PageProps { searchParams: Promise<{ q?: string; page?: string; spec?: string; mode?: string }> }

export default async function AttendeesPage({ searchParams }: PageProps) {
  const session = await auth();
  if (!session?.user) redirect('/auth/signin');
  const params = await searchParams;
  const rawQuery = (params.q ?? '').slice(0, 200);
  const page = Number.parseInt(params.page ?? '1', 10);
  let parsed = parseAttendeeSearch('');
  let searchNotice: string | undefined;
  try {
    if (params.spec) {
      if (params.spec.length > 12000) throw new Error('Oversized search');
      parsed = validateSearchSpecification(JSON.parse(params.spec));
    } else if (params.mode === 'literal') parsed = parseAttendeeSearch(rawQuery);
    else if (rawQuery) searchNotice = 'Submit your search to interpret it, or select literal profile text.';
  } catch { searchNotice = 'These search filters are invalid. Submit the search again.'; }
  // No AI calls during rendering, link prefetching or pagination.
  const result = searchNotice ? { rows: [], total: 0, page: 1, pageSize: 25 }
    : await searchAttendeeDirectory(parsed, Number.isFinite(page) ? page : 1);
  return <AttendeeDirectory result={result} rawQuery={rawQuery} parsed={parsed} searchNotice={searchNotice} specification={params.spec} mode={params.mode} />;
}
