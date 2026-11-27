import Link from 'next/link';
import { auth, signOut } from '@/auth';
import { Navigation } from './Navigation';
import { UserRole } from '@/server/models/user';

export async function AppHeader() {
  const session = await auth();
  const signOutForm = (
    <form action={async () => { 'use server'; await signOut({ redirectTo: '/auth/signin' }); }}>
      <button type="submit" className="w-full rounded px-2 py-2 text-left text-sm font-semibold text-red-300 hover:bg-red-500/15 hover:text-red-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-300">Sign out</button>
    </form>
  );

  return (
    <header className="bg-mongodb-evergreen">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/" aria-label="Event Tracker home" className="flex shrink-0 items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-mongodb-green text-mongodb-evergreen" aria-hidden="true">✓</span>
          <span className="whitespace-nowrap text-lg font-semibold tracking-tight text-white sm:text-xl">Event Tracker</span>
        </Link>
        <Navigation userRole={session?.user?.role} userEmail={session?.user?.email}
          isAdmin={session?.user?.role === UserRole.Admin} signOutForm={signOutForm} />
      </div>
    </header>
  );
}
