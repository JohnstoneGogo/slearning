import { NextRequest, NextResponse } from 'next/server';

const PROTECTED = ['/dashboard', '/earnings', '/withdraw', '/profile', '/learn', '/activate', '/verify'];
const AUTH_ONLY = ['/login', '/signup']; // redirect to dashboard if already logged in

function getToken(req: NextRequest) {
  return req.cookies.get('token')?.value || req.headers.get('authorization')?.replace('Bearer ', '') || '';
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const token = getToken(req);

  const isProtected = PROTECTED.some(p => pathname === p || pathname.startsWith(p + '/'));
  const isAuthPage = AUTH_ONLY.some(p => pathname === p);

  if (isProtected && !token) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  if (isAuthPage && token) {
    const url = req.nextUrl.clone();
    url.pathname = '/dashboard';
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard', '/earnings', '/withdraw', '/profile', '/learn/:path*', '/activate', '/verify', '/login', '/signup'],
};
