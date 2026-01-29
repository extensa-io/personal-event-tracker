import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import {
  findPresentationById,
  updatePresentation,
  deletePresentation,
} from '@/server/repositories/presentationRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.READ, async () => {
    const { id } = await params;
    const presentation = await findPresentationById(id);

    if (!presentation) {
      return NextResponse.json({ error: 'Presentation not found' }, { status: 404 });
    }

    return NextResponse.json(presentation);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const body = await request.json();

    if (!body.name) {
      return NextResponse.json(
        { error: 'Presentation name is required' },
        { status: 400 }
      );
    }

    const presentation = await updatePresentation(id, body.name);

    if (!presentation) {
      return NextResponse.json({ error: 'Presentation not found' }, { status: 404 });
    }

    return NextResponse.json(presentation);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.DELETE, async () => {
    const { id } = await params;
    const deleted = await deletePresentation(id);

    if (!deleted) {
      return NextResponse.json({ error: 'Presentation not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  });
}
