import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { PresenterRole } from '@/server/models/enums';
import {
  findPresenterById,
  updatePresenter,
  deletePresenter,
} from '@/server/repositories/presenterRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.READ, async () => {
    const { id } = await params;
    const presenter = await findPresenterById(id);

    if (!presenter) {
      return NextResponse.json({ error: 'Presenter not found' }, { status: 404 });
    }

    return NextResponse.json(presenter);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const body = await request.json();

    if (!body.name) {
      return NextResponse.json(
        { error: 'Presenter name is required' },
        { status: 400 }
      );
    }

    if (!body.role) {
      return NextResponse.json(
        { error: 'Presenter role is required' },
        { status: 400 }
      );
    }

    const validRoles = Object.values(PresenterRole) as string[];
    if (!validRoles.includes(body.role)) {
      return NextResponse.json(
        { error: `Invalid presenter role. Valid values: ${validRoles.join(', ')}` },
        { status: 400 }
      );
    }

    const presenter = await updatePresenter(id, body.name.trim(), body.role);

    if (!presenter) {
      return NextResponse.json({ error: 'Presenter not found' }, { status: 404 });
    }

    return NextResponse.json(presenter);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.DELETE, async () => {
    const { id } = await params;
    const deleted = await deletePresenter(id);

    if (!deleted) {
      return NextResponse.json({ error: 'Presenter not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  });
}
