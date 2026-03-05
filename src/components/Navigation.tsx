'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { UserRole } from '@/server/models/user';

interface NavigationProps {
  userRole?: UserRole;
}

const navItems = [
  { href: '/', label: 'Events', icon: 'calendar' },
  { href: '/plans', label: 'Enablement Plans', icon: 'clipboard' },
  { href: '/stats', label: 'Stats', icon: 'chart' },
  { href: '/reports', label: 'Reports', icon: 'document', disabled: true },
];

const icons = {
  calendar: (
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
  ),
  chart: (
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
  ),
  clipboard: (
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
  ),
  document: (
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
  ),
  users: (
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
  ),
};

export function Navigation({ userRole }: NavigationProps) {
  const pathname = usePathname();
  const isAdmin = userRole === UserRole.Admin;

  return (
    <nav className="flex items-center gap-1">
      {navItems.map((item) => {
        const isActive = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
        const Icon = icons[item.icon as keyof typeof icons];

        if (item.disabled) {
          return (
            <span
              key={item.href}
              className="flex items-center gap-2 px-4 py-2 text-sm text-mongodb-slate/50 cursor-not-allowed"
              title="Coming soon"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {Icon}
              </svg>
              {item.label}
            </span>
          );
        }

        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-2 px-4 py-2 text-sm rounded-lg transition-colors ${
              isActive
                ? 'bg-mongodb-green/20 text-mongodb-green font-medium'
                : 'text-mongodb-slate hover:text-white hover:bg-white/5'
            }`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {Icon}
            </svg>
            {item.label}
          </Link>
        );
      })}
      {isAdmin && (
        <Link
          href="/admin/users"
          className={`flex items-center gap-2 px-4 py-2 text-sm rounded-lg transition-colors ${
            pathname.startsWith('/admin')
              ? 'bg-mongodb-green/20 text-mongodb-green font-medium'
              : 'text-mongodb-slate hover:text-white hover:bg-white/5'
          }`}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            {icons.users}
          </svg>
          Users
        </Link>
      )}
    </nav>
  );
}
