import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';

function safeNext(value: string | null) {
  return value?.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/dashboard';
}

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const callbackUrl = new URL('/auth/google/finish', requestUrl.origin);
  const nextPath = safeNext(requestUrl.searchParams.get('next'));
  const referrer = requestUrl.searchParams.get('ref');
  if (nextPath !== '/dashboard') callbackUrl.searchParams.set('next', nextPath);
  if (referrer) callbackUrl.searchParams.set('ref', referrer);

  const providerError = requestUrl.searchParams.get('error_description') || requestUrl.searchParams.get('error');
  const code = requestUrl.searchParams.get('code');
  if (providerError || !code) {
    callbackUrl.searchParams.set('error', providerError || 'Google sign-in did not return an authorization code. Please try again.');
    return NextResponse.redirect(callbackUrl);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    callbackUrl.searchParams.set('error', 'Supabase authentication is not configured.');
    return NextResponse.redirect(callbackUrl);
  }

  const response = NextResponse.redirect(callbackUrl);
  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    callbackUrl.searchParams.set('error', error.message);
    response.headers.set('Location', callbackUrl.toString());
  }
  return response;
}
