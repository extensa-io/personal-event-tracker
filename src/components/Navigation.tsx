'use client';

import { ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { getRoleDisplayName } from '@/lib/client/permissions';
import { UserRole } from '@/server/models/user';

interface NavigationProps {
  userRole?: UserRole;
  userEmail?: string;
  signOutForm: ReactNode;
  isAdmin: boolean;
}

export function isNavigationItemActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' || pathname.startsWith('/events/') : pathname === href || pathname.startsWith(`${href}/`);
}

const items = [
  { href: '/', label: 'Events' },
  { href: '/plans', label: 'Plans' },
  { href: '/attendees', label: 'Attendees' },
  { href: '/stats', label: 'Stats' },
  { href: '/reports', label: 'Reports' },
];

export function Navigation({ userRole, userEmail, signOutForm, isAdmin }: NavigationProps) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const active = (href: string) => isNavigationItemActive(pathname, href);
  const closeDrawer = () => {
    setDrawerOpen(false);
    requestAnimationFrame(() => menuButton.current?.focus());
  };

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { closeDrawer(); return; }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = [...drawerRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    drawerRef.current?.querySelector<HTMLElement>('a[href]')?.focus();
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setAccountOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [accountOpen]);

  const links = (onNavigate?: () => void) => items.map(item => (
    <Link key={item.href} href={item.href} onClick={onNavigate} aria-current={active(item.href) ? 'page' : undefined}
      className={`rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors ${active(item.href) ? 'bg-mongodb-green/20 text-mongodb-green font-semibold' : 'text-mongodb-slate hover:bg-white/5 hover:text-white'}`}>
      {item.label}
    </Link>
  ));

  const signOut = () => (
    <div onClick={() => setAccountOpen(false)} className="text-sm text-mongodb-slate hover:text-white">
      {signOutForm}
    </div>
  );

  return (
    <div className="flex min-w-0 items-center gap-2">
      <nav aria-label="Primary navigation" className="hidden xl:flex items-center gap-1">{links()}</nav>
      <div className="hidden xl:block relative" ref={accountRef}>
        <button type="button" aria-haspopup="menu" aria-expanded={accountOpen} onClick={() => setAccountOpen(value => !value)}
          className="max-w-[220px] truncate rounded-lg px-3 py-2 text-sm text-mongodb-slate hover:bg-white/5 hover:text-white">
          {userEmail || (userRole ? getRoleDisplayName(userRole) : 'Account')}
        </button>
        {accountOpen && <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl border border-white/10 bg-mongodb-evergreen p-3 shadow-xl">
          {userRole && <div className="mb-2"><span className="inline-flex rounded-full border border-mongodb-green/50 bg-mongodb-green/15 px-3 py-1.5 text-sm font-semibold tracking-wide text-mongodb-mint shadow-sm">Role: {getRoleDisplayName(userRole)}</span></div>}
          {userEmail && <div className="mb-3 break-all text-xs text-mongodb-slate">{userEmail}</div>}
          {isAdmin && <Link role="menuitem" href="/admin/users" onClick={() => setAccountOpen(false)} className="mb-2 block rounded px-2 py-2 text-sm text-white hover:bg-white/10">User management</Link>}
          {signOut()}
        </div>}
      </div>
      <button ref={menuButton} type="button" className="xl:hidden inline-flex items-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-sm text-white hover:bg-white/10"
        aria-expanded={drawerOpen} aria-controls="primary-navigation-drawer" onClick={() => setDrawerOpen(true)}>
        <span aria-hidden="true">☰</span><span>Menu</span>
      </button>
      {drawerOpen && <div className="fixed inset-0 z-50 xl:hidden" role="presentation">
        <button type="button" aria-label="Close navigation" className="absolute inset-0 h-full w-full bg-black/50" onClick={closeDrawer} />
        <div id="primary-navigation-drawer" ref={drawerRef} role="dialog" aria-modal="true" aria-label="Site navigation" className="absolute right-0 top-0 flex h-full w-[min(22rem,90vw)] flex-col gap-2 overflow-y-auto bg-mongodb-evergreen p-5 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-semibold text-white">Navigation</span>
            <button type="button" onClick={closeDrawer} aria-label="Close menu" className="rounded p-2 text-white hover:bg-white/10">✕</button>
          </div>
          <nav aria-label="Primary navigation" className="flex flex-col gap-1">{links(() => setDrawerOpen(false))}</nav>
          <div className="mt-auto border-t border-white/15 pt-4">
            {userRole && <span className="mb-3 inline-flex rounded-full border border-mongodb-green/50 bg-mongodb-green/15 px-3 py-1.5 text-sm font-semibold tracking-wide text-mongodb-mint shadow-sm">Role: {getRoleDisplayName(userRole)}</span>}
            {userEmail && <p className="mb-3 break-all text-sm text-mongodb-slate">{userEmail}</p>}
            {isAdmin && <Link href="/admin/users" onClick={closeDrawer} className="mb-3 block rounded px-2 py-2 text-sm text-white hover:bg-white/10">User management</Link>}
            {signOut()}
          </div>
        </div>
      </div>}
    </div>
  );
}
