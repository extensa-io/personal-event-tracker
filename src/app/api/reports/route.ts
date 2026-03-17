import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findAllReports, createReport, findReportBySlug } from '@/server/repositories/reportRepository';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    const reports = await findAllReports();
    return NextResponse.json(reports);
  });
}

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.CREATE, async () => {
    const body = await request.json();

    if (!body.title || !body.slug || !body.teaser || !body.content || !body.period?.fiscalYear) {
      return NextResponse.json(
        { error: 'title, slug, teaser, content, and period.fiscalYear are required' },
        { status: 400 }
      );
    }

    if (!/^[a-z0-9-]+$/.test(body.slug)) {
      return NextResponse.json(
        { error: 'slug must contain only lowercase letters, numbers, and hyphens' },
        { status: 400 }
      );
    }

    const existing = await findReportBySlug(body.slug);
    if (existing) {
      return NextResponse.json({ error: 'A report with this slug already exists' }, { status: 409 });
    }

    const report = await createReport({
      ...body,
      status: body.status ?? 'draft',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return NextResponse.json(report, { status: 201 });
  });
}
