import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { buildPromptContext } from '@/lib/report-scope';
import { generateContent } from '@/lib/report-ai';
import { normalizeScopeFromJson, normalizePresenter } from '@/lib/report-scope-parse';
import { findPresenterNames } from '@/server/repositories/presenterRepository';

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const body = await request.json();
    const scope = normalizeScopeFromJson(body.scope);
    if (!scope) {
      return NextResponse.json({ error: 'scope is required' }, { status: 400 });
    }
    const presenter = normalizePresenter(body.presenter, await findPresenterNames());
    if (presenter === null) {
      return NextResponse.json({ error: 'unknown presenter' }, { status: 400 });
    }
    try {
      const ctx = await buildPromptContext(scope, body.period, presenter);
      const content = await generateContent(ctx);
      return NextResponse.json({ content });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  });
}
