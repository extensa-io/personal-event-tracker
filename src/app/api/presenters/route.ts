import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { PresenterRole } from '@/server/models/enums';
import {
  findAllPresenters,
  createPresenter,
} from '@/server/repositories/presenterRepository';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    const presenters = await findAllPresenters();
    return NextResponse.json(presenters);
  });
}

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.CREATE, async () => {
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

    try {
      const presenter = await createPresenter(body.name.trim(), body.role);
      return NextResponse.json(presenter, { status: 201 });
    } catch (error) {
      if (error instanceof Error && error.message === 'Presenter already exists') {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      throw error;
    }
  });
}
