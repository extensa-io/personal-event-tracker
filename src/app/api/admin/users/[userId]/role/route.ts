import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { updateUserRole } from '@/server/repositories/userRepository';
import { UserRole } from '@/server/models/user';

type RouteParams = { params: Promise<{ userId: string }> };

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.MANAGE_USERS, async (context) => {
    const { userId } = await params;
    const body = await request.json();

    if (!body.role) {
      return NextResponse.json(
        { error: 'Role is required' },
        { status: 400 }
      );
    }

    const validRoles = Object.values(UserRole);
    if (!validRoles.includes(body.role)) {
      return NextResponse.json(
        { error: `Invalid role. Valid values: ${validRoles.join(', ')}` },
        { status: 400 }
      );
    }

    // Prevent self-demotion from admin
    if (context.userId === userId && body.role !== UserRole.Admin) {
      return NextResponse.json(
        { error: 'Cannot change your own role' },
        { status: 403 }
      );
    }

    const user = await updateUserRole(userId, body.role);

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(user);
  });
}
