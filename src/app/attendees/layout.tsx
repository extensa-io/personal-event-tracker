import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { AppHeader } from '@/components/AppHeader';

export default async function AttendeesLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect('/auth/signin');
  return <div className="min-h-screen bg-mongodb-mist"><AppHeader /><main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">{children}</main></div>;
}
