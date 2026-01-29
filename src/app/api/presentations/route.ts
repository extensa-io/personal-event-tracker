import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import {
  findAllPresentations,
  createPresentation,
} from '@/server/repositories/presentationRepository';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    const presentations = await findAllPresentations();
    return NextResponse.json(presentations);
  });
}

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.CREATE, async () => {
    const body = await request.json();

    if (!body.name) {
      return NextResponse.json(
        { error: 'Presentation name is required' },
        { status: 400 }
      );
    }

    try {
      const presentation = await createPresentation(body.name);
      return NextResponse.json(presentation, { status: 201 });
    } catch (error) {
      if (error instanceof Error && error.message === 'Presentation already exists') {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      throw error;
    }
  });
}
