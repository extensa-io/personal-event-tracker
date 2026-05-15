import { AppHeader } from '@/components/AppHeader';

export default function ReportsAdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-mongodb-mist">
      <AppHeader />
      <main className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
