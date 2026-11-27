import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { parseAttendeeSearch } from '@/lib/attendeeSearch';
import { searchAttendeeDirectory } from '@/server/repositories/attendeeDirectoryRepository';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    const query = parseAttendeeSearch(request.nextUrl.searchParams.get('q') ?? '');
    const rawPage = request.nextUrl.searchParams.get('page') ?? '1';
    const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 1;
    const result = await searchAttendeeDirectory(query, page);
    return NextResponse.json({ ...result, interpreted: query.interpreted });
  });
}
