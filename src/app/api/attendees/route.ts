import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { createHash } from 'node:crypto';
import { interpretAttendeeSearch, withSearchBudget, SearchInterpretationError } from '@/lib/attendeeSearchInterpreter';
import { parseAttendeeSearch, validateSearchSpecification, searchSpecification } from '@/lib/attendeeSearch';
import { searchAttendeeDirectory } from '@/server/repositories/attendeeDirectoryRepository';

function searchError(error: unknown) {
  if (error instanceof SearchInterpretationError) return NextResponse.json({ error: error.message }, { status: error.code === 'RATE_LIMIT' ? 429 : error.code === 'INVALID' ? 400 : 503 });
  return NextResponse.json({ error: 'Invalid search specification' }, { status: 400 });
}

/** User-triggered interpretation, not a render/prefetch side effect. */
export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async (context) => {
    if (Number(request.headers.get('content-length') ?? 0) > 2000) return NextResponse.json({ error: 'Request too large' }, { status: 413 });
    try {
      const body = await request.json();
      if (typeof body.q !== 'string' || body.q.length > 200) return NextResponse.json({ error: 'Enter a search of 1–200 characters.' }, { status: 400 });
      const actor = context.userId ?? createHash('sha256').update(request.headers.get('authorization') ?? '').digest('hex');
      const interpretation = await withSearchBudget(actor, () => interpretAttendeeSearch(body.q));
      if (interpretation.status === 'clarify') return NextResponse.json(interpretation, { status: 422 });
      return NextResponse.json({ status: 'ready', specification: searchSpecification(interpretation.query), interpreted: interpretation.query.interpreted });
    } catch (error) { return searchError(error); }
  });
}

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async (context) => {
    let query;
    const raw = request.nextUrl.searchParams.get('q') ?? '';
    try {
      const spec = request.nextUrl.searchParams.get('spec');
      if (spec && spec.length > 12000) return NextResponse.json({ error: 'Search specification is too large' }, { status: 400 });
      if (spec) query = validateSearchSpecification(JSON.parse(spec));
      else if (request.nextUrl.searchParams.get('mode') === 'literal' || !raw.trim()) query = parseAttendeeSearch(raw);
      else {
        const actor = context.userId ?? createHash('sha256').update(request.headers.get('authorization') ?? '').digest('hex');
        const interpretation = await withSearchBudget(actor, () => interpretAttendeeSearch(raw));
        if (interpretation.status === 'clarify') return NextResponse.json(interpretation, { status: 422 });
        query = interpretation.query;
      }
    } catch (error) {
      return searchError(error);
    }
    const rawPage = request.nextUrl.searchParams.get('page') ?? '1';
    const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 1;
    const result = await searchAttendeeDirectory(query, page);
    return NextResponse.json({ ...result, interpreted: query.interpreted, specification: searchSpecification(query) });
  });
}
