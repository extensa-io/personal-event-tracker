import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import {
  findAllPresentations,
  createPresentation,
  seedPresentations,
} from '@/server/repositories/presentationRepository';

export async function GET(request: NextRequest) {
  return withAuth(request, async () => {
    const presentations = await findAllPresentations();
    return NextResponse.json(presentations);
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async () => {
    const body = await request.json();

    if (body.seed === true) {
      const count = await seedPresentations();
      return NextResponse.json({ seeded: count }, { status: 201 });
    }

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
