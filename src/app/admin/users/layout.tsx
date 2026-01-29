import { auth, signOut } from '@/auth';
import { Navigation } from '@/components/Navigation';
import { getRoleBadgeColor, getRoleDisplayName } from '@/lib/client/permissions';

export default async function AdminUsersLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  return (
    <div className="min-h-screen bg-mongodb-mist">
      <header className="bg-mongodb-evergreen">
        <div className="max-w-7xl mx-auto px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-8">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-mongodb-green rounded-md flex items-center justify-center">
                  <svg className="w-5 h-5 text-mongodb-evergreen" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                  </svg>
                </div>
                <h1 className="text-xl font-semibold text-white tracking-tight">
                  Event Tracker
                </h1>
              </div>
              <Navigation userRole={session?.user?.role} />
            </div>
            <div className="flex items-center gap-6">
              {session?.user?.role && (
                <span className={`px-2 py-1 text-xs font-medium rounded-md ${getRoleBadgeColor(session.user.role)}`}>
                  {getRoleDisplayName(session.user.role)}
                </span>
              )}
              <span className="text-sm text-mongodb-slate">{session?.user?.email}</span>
              <form
                action={async () => {
                  'use server';
                  await signOut({ redirectTo: '/auth/signin' });
                }}
              >
                <button
                  type="submit"
                  className="text-sm text-mongodb-slate hover:text-white transition-colors"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
