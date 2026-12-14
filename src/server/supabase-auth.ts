import { createClient } from '@supabase/supabase-js';
import { createServerClient, parseCookieHeader } from '@supabase/ssr';

function supabaseCredentials() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase Auth requires SUPABASE_URL and a public anon/publishable key.');
  return { url, key };
}

export function createSupabaseAuthClient() {
  const { url, key } = supabaseCredentials();
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function createSupabaseRequestClient(req: Request) {
  const { url, key } = supabaseCredentials();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => parseCookieHeader(req.headers.get('cookie') || ''),
      setAll: () => {},
    },
  });
}
