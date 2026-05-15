import Link from 'next/link';
import { auth, signOut } from '@/auth';
import { Navigation } from './Navigation';
import { getRoleBadgeColor, getRoleDisplayName } from '@/lib/client/permissions';

export async function AppHeader() {
  const session = await auth();

  return (
    <header className="bg-mongodb-evergreen">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Main row */}
        <div className="flex items-center justify-between py-4 sm:py-5">
          <div className="flex items-center gap-3 sm:gap-8">
            <Link href="/" className="flex items-center gap-3">
              <div className="w-8 h-8 bg-mongodb-green rounded-md flex items-center justify-center shrink-0">
                <svg className="w-5 h-5 text-mongodb-evergreen" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                </svg>
              </div>
              <span className="text-lg sm:text-xl font-semibold text-white tracking-tight whitespace-nowrap">
                Event Tracker
              </span>
            </Link>
            {/* Desktop nav — hidden on mobile, shown in second row instead */}
            <div className="hidden sm:block">
              <Navigation userRole={session?.user?.role} />
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-6">
            {session?.user?.role && (
              <span className={`hidden sm:inline-flex px-2 py-1 text-xs font-medium rounded-md ${getRoleBadgeColor(session.user.role)}`}>
                {getRoleDisplayName(session.user.role)}
              </span>
            )}
            <span className="hidden sm:block text-sm text-mongodb-slate truncate max-w-[200px]">
              {session?.user?.email}
            </span>
            <form
              action={async () => {
                'use server';
                await signOut({ redirectTo: '/auth/signin' });
              }}
            >
              <button type="submit" className="text-sm text-mongodb-slate hover:text-white transition-colors whitespace-nowrap">
                Sign out
              </button>
            </form>
          </div>
        </div>

        {/* Mobile nav row */}
        <div className="sm:hidden border-t border-white/10 pb-2">
          <Navigation userRole={session?.user?.role} className="flex items-center justify-around" />
        </div>
      </div>
    </header>
  );
}
