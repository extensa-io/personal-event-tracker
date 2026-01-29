import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { UserRole } from '@/server/models/user';
import { getAllUsers } from '@/server/repositories/userRepository';
import { UserManagementTable } from '@/components/admin/UserManagementTable';

export default async function AdminUsersPage() {
  const session = await auth();

  if (session?.user?.role !== UserRole.Admin) {
    redirect('/');
  }

  const users = await getAllUsers();

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-mongodb-evergreen mb-2">User Management</h1>
        <p className="text-mongodb-slate">
          Manage user roles and permissions. Only admins can access this page.
        </p>
      </div>

      <UserManagementTable users={users} currentUserId={session.user.id} />
    </div>
  );
}
