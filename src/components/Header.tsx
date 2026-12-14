'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { api } from '@/lib/api';
import { useAuth } from './Providers';
import { LogoMark } from './Logo';

interface Note { id: number; title: string; body: string; link: string | null; read: boolean }
interface NavCategory { id: number; name: string }

/* ── Courses dropdown ── */
function CoursesDropdown({ categories, path, desktop = false }: {
  categories: NavCategory[]; path: string; desktop?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = path.startsWith('/courses');

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const toggle = () => setOpen(o => !o);

  return (
    <div
      ref={ref}
      className={`nav-dd-wrap${active ? ' on' : ''}`}
      onMouseEnter={desktop ? () => setOpen(true) : undefined}
      onMouseLeave={desktop ? () => setOpen(false) : undefined}
    >
      <button
        className={`nav-dd-trigger${active ? ' on' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={toggle}
      >
        Courses
        <svg className={`nav-dd-caret${open ? ' open' : ''}`} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="nav-dropdown-menu"
            aria-label="Course categories"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <Link href="/courses" onClick={() => setOpen(false)}>All courses</Link>
            {categories.map(c => (
              <Link key={c.id} href={`/courses?cat=${c.id}`} onClick={() => setOpen(false)}>{c.name}</Link>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── Help dropdown ── */
function HelpDropdown({ path, desktop = false }: { path: string; desktop?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = path === '/faq' || path === '/contact' || path.startsWith('/p/help');

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  return (
    <div
      ref={ref}
      className={`nav-dd-wrap${active ? ' on' : ''}`}
      onMouseEnter={desktop ? () => setOpen(true) : undefined}
      onMouseLeave={desktop ? () => setOpen(false) : undefined}
    >
      <button
        className={`nav-dd-trigger${active ? ' on' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        Help
        <svg className={`nav-dd-caret${open ? ' open' : ''}`} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="nav-dropdown-menu"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <Link href="/faq" onClick={() => setOpen(false)}>Frequently asked questions</Link>
            <Link href="/p/help" onClick={() => setOpen(false)}>Help centre</Link>
            <Link href="/contact" onClick={() => setOpen(false)}>Contact us</Link>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── Main Header ── */
export default function Header({ name, categories }: { name: string; categories: NavCategory[] }) {
  const { me, logout, mounted } = useAuth();
  const path = usePathname();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [panel, setPanel] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 16);
    window.addEventListener('scroll', h, { passive: true });
    h();
    return () => window.removeEventListener('scroll', h);
  }, []);

  useEffect(() => { setOpen(false); setPanel(false); }, [path]);

  useEffect(() => {
    if (me) api<Note[]>('/me/notifications').then(setNotes).catch(() => {});
    else setNotes(null);
  }, [me, path]);

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  useEffect(() => {
    if (!panel) return;
    const h = (e: MouseEvent) => {
      if (!panelRef.current?.contains(e.target as Node) && !bellRef.current?.contains(e.target as Node)) setPanel(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [panel]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); setPanel(false); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  const unread = notes?.filter(n => !n.read).length ?? 0;
  const on = (p: string) => path.startsWith(p) ? 'on' : '';

  const togglePanel = async () => {
    setPanel(p => !p);
    if (!panel && unread) {
      await api('/me/notifications/read', { body: {} }).catch(() => {});
      setNotes(n => n && n.map(x => ({ ...x, read: true })));
    }
  };

  const downloadLink = (className: string, closeMenu = false) => (
    <Link href="/download" className={className} onClick={closeMenu ? () => setOpen(false) : undefined}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <path d="m7 10 5 5 5-5M12 15V3" />
      </svg>
      Download app
    </Link>
  );

  if (path === '/login' || path === '/signup') return null;

  return (
    <>
      {/* ── Floating nav bar ── */}
      <motion.div
        className="nav-float-outer"
        initial={reduced ? false : { opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      >
        <header
          className={`top nav-glass${scrolled ? ' scrolled' : ''}`}
          role="banner"
        >
          <div className="nav-inner">
            {/* Logo */}
            <Link className="brand" href={me ? '/dashboard' : '/'} aria-label={`${name} — home`}>
              <LogoMark /><span>{name}</span>
            </Link>

            {/* Desktop nav */}
            <nav className="desk-nav" aria-label="Main navigation">
              {!mounted ? null : me ? (
                <>
                  <Link className={on('/dashboard')} href="/dashboard">Dashboard</Link>
                  <CoursesDropdown categories={categories} path={path} desktop />
                  <Link className={on('/earnings')} href="/earnings">Earnings</Link>
                  <Link className={on('/withdraw')} href="/withdraw">Withdraw</Link>
                  <Link className={on('/profile')} href="/profile">Profile</Link>
                  {me.role === 'admin' && <Link href="/admin" className={on('/admin')}>Admin</Link>}
                  <HelpDropdown path={path} desktop />
                  {downloadLink('btn sm nav-download')}
                  <button ref={bellRef} className="btn sm bell" onClick={togglePanel}
                    aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
                    aria-expanded={panel} aria-haspopup="true">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" /></svg>
                    {unread > 0 && <span className="dot" aria-hidden="true">{unread}</span>}
                  </button>
                  <button className="btn sm" onClick={logout}>Log out</button>
                </>
              ) : (
                <>
                  <Link href="/">Home</Link>
                  <CoursesDropdown categories={categories} path={path} desktop />
                  <Link className={on('/about')} href="/about">About</Link>
                  <a href="/#how">How it works</a>
                  <a href="/#why">Why us</a>
                  <HelpDropdown path={path} desktop />
                  {downloadLink('btn sm nav-download')}
                  <Link className="btn sm nav-login" href="/login">Log in</Link>
                  <Link className="btn sm primary nav-signup" href="/signup">Sign up free</Link>
                </>
              )}
            </nav>

            {/* Burger */}
            <button
              className={`burger${open ? ' active' : ''}`}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
              aria-controls="mobile-drawer"
              onClick={() => setOpen(o => !o)}
            >
              <span className="burger-box" aria-hidden="true">
                <span /><span /><span />
              </span>
            </button>

            {/* Notification panel */}
            <AnimatePresence>
              {panel && (
                <motion.div
                  ref={panelRef}
                  className="panel"
                  role="dialog"
                  aria-label="Notifications"
                  aria-modal="true"
                  initial={{ opacity: 0, y: -8, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.97 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="panel-head">
                    <span className="panel-title">Notifications</span>
                    <button className="btn sm" onClick={() => setPanel(false)} aria-label="Close notifications">✕</button>
                  </div>
                  {notes?.length
                    ? notes.map(n => (
                      <Link key={n.id} href={n.link || '/dashboard'} className={n.read ? '' : 'unread'}>
                        <b>{n.title}</b><br /><small>{n.body}</small>
                      </Link>
                    ))
                    : <p className="muted" style={{ padding: '12px 16px', margin: 0 }}>No notifications yet.</p>
                  }
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </header>
      </motion.div>

      {/* ── Mobile overlay ── */}
      <AnimatePresence>
        {open && (
          <motion.div
            className="drawer-overlay"
            aria-hidden="true"
            onClick={() => setOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
          />
        )}
      </AnimatePresence>

      {/* ── Mobile drawer ── */}
      <AnimatePresence>
        {open && (
          <motion.div
            id="mobile-drawer"
            className="drawer drawer-open"
            aria-label="Mobile navigation"
            role="dialog"
            aria-modal="true"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="drawer-head">
              <Link className="brand" href={me ? '/dashboard' : '/'} onClick={() => setOpen(false)}>
                <LogoMark /><span>{name}</span>
              </Link>
              <button className="drawer-close" aria-label="Close menu" onClick={() => setOpen(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <nav className="drawer-nav" aria-label="Mobile navigation">
              {!mounted ? null : me ? (
                <>
                  <Link className={on('/dashboard')} href="/dashboard" onClick={() => setOpen(false)}>Dashboard</Link>
                  <CoursesDropdown categories={categories} path={path} />
                  <Link className={on('/earnings')} href="/earnings" onClick={() => setOpen(false)}>Earnings</Link>
                  <Link className={on('/withdraw')} href="/withdraw" onClick={() => setOpen(false)}>Withdraw</Link>
                  <Link className={on('/profile')} href="/profile" onClick={() => setOpen(false)}>Profile</Link>
                  {me.role === 'admin' && <Link href="/admin" className={on('/admin')} onClick={() => setOpen(false)}>Admin</Link>}
                  <HelpDropdown path={path} />
                  {downloadLink('btn block nav-download', true)}
                  <div className="drawer-divider" />
                  <button className="btn block" onClick={logout}>Log out</button>
                </>
              ) : (
                <>
                  <Link href="/" onClick={() => setOpen(false)}>Home</Link>
                  <CoursesDropdown categories={categories} path={path} />
                  <Link className={on('/about')} href="/about" onClick={() => setOpen(false)}>About</Link>
                  <a href="/#how" onClick={() => setOpen(false)}>How it works</a>
                  <a href="/#why" onClick={() => setOpen(false)}>Why us</a>
                  <HelpDropdown path={path} />
                  {downloadLink('btn block nav-download', true)}
                  <div className="drawer-divider" />
                  <Link className="btn block nav-login" href="/login" onClick={() => setOpen(false)}>Log in</Link>
                  <Link className="btn block primary nav-signup" href="/signup" onClick={() => setOpen(false)}>Sign up free</Link>
                </>
              )}
            </nav>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
