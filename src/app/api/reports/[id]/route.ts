import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findReportById, updateReport, deleteReport } from '@/server/repositories/reportRepository';
import { normalizeScopeFromJson, normalizePresenter } from '@/lib/report-scope-parse';
import { findPresenterNames } from '@/server/repositories/presenterRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.READ, async () => {
    const { id } = await params;
    const report = await findReportById(id);
    if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    return NextResponse.json(report);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const body = await request.json();

    const updates: Record<string, unknown> = { ...body };
    if ('scope' in body && body.scope) {
      const normalized = normalizeScopeFromJson(body.scope);
      if (!normalized) {
        return NextResponse.json({ error: 'invalid scope' }, { status: 400 });
      }
      updates.scope = normalized;
    } else {
      delete updates.scope;
    }
    if ('presenter' in body) {
      const presenter = normalizePresenter(body.presenter, await findPresenterNames());
      if (presenter === null) {
        return NextResponse.json({ error: 'unknown presenter' }, { status: 400 });
      }
      if (presenter === undefined) delete updates.presenter; else updates.presenter = presenter;
    }

    const report = await updateReport(id, updates);
    if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    return NextResponse.json(report);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.DELETE, async () => {
    const { id } = await params;
    const deleted = await deleteReport(id);
    if (!deleted) return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  });
}
