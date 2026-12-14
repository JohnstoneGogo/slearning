import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';

const PROTECTED = ['/dashboard', '/earnings', '/withdraw', '/profile', '/learn', '/activate', '/verify', '/admin'];

export function authRedirect(req: NextRequest, isAuthenticated: boolean) {
  const { pathname } = req.nextUrl;
  const isProtected = PROTECTED.some(p => pathname === p || pathname.startsWith(p + '/'));

  if (isProtected && !isAuthenticated) {
    const url = req.nextUrl.clone();
    url.pathname = pathname === '/admin' || pathname.startsWith('/admin/')
      ? '/admin-login'
      : '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  return null;
}

function copyRefreshState(from: NextResponse, to: NextResponse) {
  for (const { name, value, ...options } of from.cookies.getAll()) {
    to.cookies.set(name, value, options);
  }
  for (const header of ['cache-control', 'expires', 'pragma']) {
    const value = from.headers.get(header);
    if (value) to.headers.set(header, value);
  }
}

export async function middleware(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase session middleware requires the project URL and public anon/publishable key.');

  let response = NextResponse.next({ request: req });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value, options } of cookiesToSet) {
          req.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
        for (const [name, value] of Object.entries(headers)) {
          response.headers.set(name, value);
        }
      },
    },
  });
  const { data, error } = await supabase.auth.getClaims();
  if (error) throw error;

  const redirect = authRedirect(req, Boolean(data?.claims?.sub));
  if (redirect) {
    copyRefreshState(response, redirect);
    return redirect;
  }
  return response;
}

export const config = {
  matcher: [
    '/dashboard', '/earnings', '/withdraw', '/profile', '/learn/:path*', '/admin/:path*',
    '/activate', '/verify', '/login', '/signup', '/admin-login', '/api/v1/:path*',
  ],
};
