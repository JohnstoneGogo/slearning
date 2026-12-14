'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from './Providers';

const HIDDEN_PATHS = ['/login', '/signup', '/admin-login'];
const ADMIN_PREFIX = '/admin';

export default function MobileNav() {
  const { me, mounted } = useAuth();
  const path = usePathname();

  // Hide on auth pages, admin, and before hydration
  if (!mounted || !me) return null;
  if (HIDDEN_PATHS.includes(path)) return null;
  if (path.startsWith(ADMIN_PREFIX)) return null;

  const active = (href: string) =>
    href === '/'
      ? path === '/'
      : path === href || path.startsWith(href + '/');

  return (
    <nav className="mob-nav" aria-label="Mobile navigation">
      <NavItem href="/" label="Home" active={active('/')} icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5Z" />
          <path d="M9 21V12h6v9" />
        </svg>
      } />
      <NavItem href="/dashboard" label="My Courses" active={active('/dashboard') || active('/learn')} icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
          <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
        </svg>
      } />
      <NavItem href="/earnings" label="Progress" active={active('/earnings')} icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      } />
      <NavItem href="/withdraw" label="Rewards" active={active('/withdraw')} icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
      } />
      <NavItem href="/profile" label="More" active={active('/profile')} icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
        </svg>
      } />
    </nav>
  );
}

function NavItem({ href, label, active, icon }: {
  href: string; label: string; active: boolean; icon: React.ReactNode;
}) {
  return (
    <Link href={href} className={`mob-nav-item${active ? ' mob-nav-active' : ''}`} aria-current={active ? 'page' : undefined}>
      <span className="mob-nav-icon">{icon}</span>
      <span className="mob-nav-label">{label}</span>
    </Link>
  );
}
