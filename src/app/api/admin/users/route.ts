import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { getAllUsers } from '@/server/repositories/userRepository';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.MANAGE_USERS, async () => {
    const users = await getAllUsers();
    return NextResponse.json(users);
  });
}
