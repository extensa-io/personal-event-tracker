import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { buildPromptContext, resolveScopeToEvents } from '@/lib/report-scope';
import { generateTitle, generateTeaser, generateContent } from '@/lib/report-ai';
import { normalizeScopeFromJson, normalizePresenter } from '@/lib/report-scope-parse';
import { findPresenterNames } from '@/server/repositories/presenterRepository';
import { createReport, findReportBySlug } from '@/server/repositories/reportRepository';
import { ReportScope } from '@/server/models/report';

function toSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80) || 'report';
}

async function uniqueSlug(base: string): Promise<string> {
  let candidate = base;
  let n = 2;
  while (await findReportBySlug(candidate)) {
    candidate = `${base}-${n++}`;
  }
  return candidate;
}

async function inferPeriod(scope: ReportScope): Promise<{ fiscalYear: string; quarter?: string }> {
  if (scope.type === 'period') {
    return { fiscalYear: scope.fiscalYear, ...(scope.quarter ? { quarter: scope.quarter } : {}) };
  }
  const events = await resolveScopeToEvents(scope);
  if (events.length === 0) return { fiscalYear: '' };
  const fyCount = new Map<string, number>();
  const qCount = new Map<string, number>();
  for (const e of events) {
    if (e.period.fiscalYear) fyCount.set(e.period.fiscalYear, (fyCount.get(e.period.fiscalYear) ?? 0) + 1);
    if (e.period.quarter) qCount.set(e.period.quarter, (qCount.get(e.period.quarter) ?? 0) + 1);
  }
  const pickMode = (m: Map<string, number>): string | undefined => {
    let best: string | undefined;
    let bestCount = 0;
    for (const [k, v] of m) {
      if (v > bestCount) { best = k; bestCount = v; }
    }
    return best;
  };
  return { fiscalYear: pickMode(fyCount) ?? '', ...(pickMode(qCount) ? { quarter: pickMode(qCount) } : {}) };
}

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.CREATE, async () => {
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
      if (ctx.events.length === 0) {
        const msg = presenter
          ? `scope and presenter filter resolve to zero events`
          : `scope resolves to zero events`;
        return NextResponse.json({ error: msg }, { status: 400 });
      }
      const [title, teaser, content] = await Promise.all([
        generateTitle(ctx),
        generateTeaser(ctx),
        generateContent(ctx),
      ]);

      const period = await inferPeriod(scope);
      const slug = await uniqueSlug(toSlug(title));

      const now = new Date();
      const report = await createReport({
        slug,
        title,
        teaser,
        content,
        status: 'draft',
        period: {
          fiscalYear: period.fiscalYear,
          ...(period.quarter ? { quarter: period.quarter } : {}),
          label: ctx.periodLabel,
        },
        scope,
        ...(presenter ? { presenter } : {}),
        createdAt: now,
        updatedAt: now,
      });

      return NextResponse.json(report, { status: 201 });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  });
}
