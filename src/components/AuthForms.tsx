'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, errMsg } from '@/lib/api';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { useAuth } from './Providers';
import GoogleSignInButton from './GoogleSignInButton';

const COUNTRIES = [
  { code: 'GH', name: 'Ghana', dialCode: '+233' },
  { code: 'NG', name: 'Nigeria', dialCode: '+234' },
] as const;
const DIAL = Object.fromEntries(COUNTRIES.map(c => [c.code, c.dialCode])) as Record<string, string>;

function useForm<T extends Record<string, string>>(init: T) {
  const [v, setV] = useState(init), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const bind = (k: keyof T) => ({ name: String(k), value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV(x => ({ ...x, [k]: e.target.value })) });
  const submit = (fn: (v: T) => Promise<void>) => async (e: React.FormEvent) => { e.preventDefault(); setErr(''); setBusy(true); try { await fn(v); } catch (x) { setErr(errMsg(x)); } setBusy(false); };
  return { v, bind, err, busy, submit };
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <div className="wrap"><section>{children}</section></div>
);

type Mode = 'login' | 'signup' | 'otp';

function AuthIcon({ kind }: { kind: 'login' | 'signup' | 'email' }) {
  return (
    <span className="auth-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {kind === 'email' ? (
          <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>
        ) : kind === 'signup' ? (
          <><circle cx="9" cy="8" r="4" /><path d="M3 21v-2a6 6 0 0 1 12 0v2M19 8v6m-3-3h6" /></>
        ) : (
          <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>
        )}
      </svg>
    </span>
  );
}

function AuthPanel({ initial }: { initial: 'login' | 'signup' }) {
  const [mode, setMode] = useState<Mode>(initial);
  const [animKey, setAnimKey] = useState(0);
  const sp = useSearchParams(), { refresh, me, loading } = useAuth(), router = useRouter();
  const nextPath = sp.get('next');
  const fl = useForm({ identifier: '', password: '' });
  const fs = useForm({ username: '', full_name: '', email: '', country: 'GH', phone: '', referrer_id: sp.get('ref') || '', password: '', confirm_password: '' });
  const [show, setShow] = useState(false);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [otp, setOtp] = useState(''), [otpErr, setOtpErr] = useState(''), [otpBusy, setOtpBusy] = useState(false);

  useEffect(() => {
    if (!loading && me) router.replace(nextPath || '/dashboard');
  }, [loading, me, nextPath, router]);

  const switchTo = (next: 'login' | 'signup') => {
    if (next === mode) return;
    setMode(next);
    setAnimKey(k => k + 1);
  };

  const submitOtp = async (e: React.FormEvent) => {
    e.preventDefault(); setOtpErr(''); setOtpBusy(true);
    try {
      const { session } = await api<{ session: { access_token: string; refresh_token: string } }>('/auth/otp/verify', {
        body: { challenge_id: challengeId, code: otp },
      });
      const { error } = await supabaseBrowser().auth.setSession(session);
      if (error) throw error;
      await refresh();
      router.push(sp.get('next') || '/dashboard');
    } catch (x) { setOtpErr(errMsg(x)); setOtpBusy(false); }
  };

  return (
    <div className="auth-panel-wrap">
      {mode !== 'otp' && (
        <div className="auth-toggle-bar">
          <button type="button" className={`auth-toggle-btn${mode === 'login' ? ' active' : ''}`} onClick={() => switchTo('login')}>Log in</button>
          <button type="button" className={`auth-toggle-btn${mode === 'signup' ? ' active' : ''}`} onClick={() => switchTo('signup')}>Sign up</button>
        </div>
      )}

      <div key={animKey} className="card formcard auth-panel auth-slide-in">
        {mode === 'otp' && challengeId ? (
          <form onSubmit={submitOtp}>
              <AuthIcon kind="email" />
            <h2>Check your email</h2>
            <p className="muted">We sent a 6-digit code to your email. Enter it to complete login.</p>
            <label>Login code
              <input value={otp} onChange={e => setOtp(e.target.value)} required minLength={6} maxLength={6} inputMode="numeric" autoComplete="one-time-code" autoFocus />
            </label>
            <p className="err" role="alert">{otpErr}</p>
            <button className="btn primary block" disabled={otpBusy}>{otpBusy ? 'Verifying…' : 'Verify code'}</button>
            <p className="muted" style={{ textAlign: 'center', marginTop: 12 }}>
              <button type="button" className="auth-back-btn" onClick={() => { setChallengeId(null); setMode('login'); setAnimKey(k => k + 1); }}>← Back to login</button>
            </p>
          </form>
        ) : mode === 'login' ? (
          <form onSubmit={fl.submit(async v => {
            const r = await api<{ needs_otp: boolean; challenge_id: string }>('/auth/login', { body: v });
            if (r.needs_otp) { setChallengeId(r.challenge_id); setMode('otp'); setAnimKey(k => k + 1); }
          })}>
            <AuthIcon kind="login" />
            <h2>Welcome back</h2>
            <p className="muted">Log in to continue learning.</p>
            <label>Username or email<input {...fl.bind('identifier')} required autoComplete="username" /></label>
            <label>Password<input {...fl.bind('password')} type={show ? 'text' : 'password'} required autoComplete="current-password" /></label>
            <label className="row auth-password-toggle" style={{ fontWeight: 400 }}>
              <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} style={{ width: 'auto', minHeight: 0 }} /> Show password
            </label>
            <p className="err" role="alert">{fl.err}</p>
            <button className="btn primary block" disabled={fl.busy}>{fl.busy ? 'Logging in…' : 'Log in'}</button>
            <GoogleSignInButton />
            <p className="muted" style={{ textAlign: 'center' }}><Link href="/forgot">Forgot password?</Link></p>
          </form>
        ) : (
          <form onSubmit={fs.submit(async v => {
            let p = v.phone.replace(/[\s-]/g, '');
            if (!p.startsWith('+')) p = DIAL[v.country] + p.replace(/^0/, '');
            const { session } = await api<{ session: { access_token: string; refresh_token: string } }>('/auth/register', { body: { ...v, phone: p } });
            const { error } = await supabaseBrowser().auth.setSession(session);
            if (error) throw error;
            await refresh();
            router.push('/verify?sent=1');
          })}>
            <AuthIcon kind="signup" />
            <h2>Create your account</h2>
            <p className="muted">Join thousands of learners today.</p>
            <div className="auth-fields-grid">
              <label>Username<input {...fs.bind('username')} required autoComplete="username" pattern="[A-Za-z0-9_]{3,20}" title="3-20 letters, numbers or underscores" /></label>
              <label>Full name<input {...fs.bind('full_name')} required autoComplete="name" /></label>
              <label className="auth-field-full">Email address<input {...fs.bind('email')} type="email" required autoComplete="email" /></label>
              <label>Country<select {...fs.bind('country')}>{COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
              <label>WhatsApp number
                <span className="phone-field">
                  <span className="phone-dial" aria-label="Country calling code">{DIAL[fs.v.country]}</span>
                  <input {...fs.bind('phone')} type="tel" required placeholder="Phone number" autoComplete="tel-national" />
                </span>
              </label>
              <label className="auth-field-full">Referrer ID (optional)<input {...fs.bind('referrer_id')} /></label>
              <label>Password<input {...fs.bind('password')} type="password" required minLength={8} autoComplete="new-password" /><small className="muted">At least 8 characters, with a letter and a number.</small></label>
              <label>Confirm password<input {...fs.bind('confirm_password')} type="password" required autoComplete="new-password" /></label>
            </div>
            <p className="err" role="alert">{fs.err}</p>
            <button className="btn primary block" disabled={fs.busy} aria-busy={fs.busy}>{fs.busy ? 'Creating account…' : 'Create account'}</button>
            <GoogleSignInButton label="Sign up with Google" />
          </form>
        )}
      </div>
    </div>
  );
}

export function LoginForm() { return <Shell><AuthPanel initial="login" /></Shell>; }
export function SignupForm() { return <Shell><AuthPanel initial="signup" /></Shell>; }

export function ForgotForm() {
  const f = useForm({ email: '' }), [done, setDone] = useState('');
  return <Shell><form className="card formcard" onSubmit={f.submit(async v => setDone((await api<{ message: string }>('/auth/forgot', { body: v })).message))}>
    <h2>Reset your password</h2>{done ? <><p>{done}</p><Link className="btn" href="/login">Back to log in</Link></> : <>
      <label>Email address<input {...f.bind('email')} type="email" required /></label><p className="err" role="alert">{f.err}</p><button className="btn primary block" disabled={f.busy}>Send reset link</button></>}</form></Shell>;
}

export function ResetForm() {
  const token = useSearchParams().get('token'), f = useForm({ password: '' }), router = useRouter(), { toast } = useAuth();
  return <Shell><form className="card formcard" onSubmit={f.submit(async v => { await api('/auth/reset', { body: { token, password: v.password } }); await supabaseBrowser().auth.signOut({ scope: 'local' }); toast('Password updated. Please log in.'); router.push('/login'); })}>
    <h2>Choose a new password</h2><label>New password<input {...f.bind('password')} type="password" required minLength={8} autoComplete="new-password" /></label>
    <p className="err" role="alert">{f.err}</p><button className="btn primary block" disabled={f.busy}>Save password</button></form></Shell>;
}

export function VerifyEmail() {
  const token = useSearchParams().get('token'), sent = useSearchParams().get('sent'), { refresh } = useAuth(), [state, setState] = useState<'wait' | 'ok' | string>('wait'), [busy, setBusy] = useState(false);
  useEffect(() => { if (!token) { setState(sent ? 'sent' : 'wait'); return; } api('/auth/verify', { body: { token } }).then(() => { setState('ok'); void refresh(); }).catch(e => setState(errMsg(e))); }, [token, sent, refresh]);
  const resend = async () => { setBusy(true); try { await api('/auth/resend', { method: 'POST' }); setState('resent'); } catch (e) { setState(errMsg(e)); } setBusy(false); };
  return <Shell><div className="card formcard">{state === 'wait' ? <p>Verifying…</p> : state === 'sent' || state === 'resent' ? <><h2>Check your email</h2><p>We sent a verification link to your email address. Open it to verify your account.</p><button className="btn primary" disabled={busy} onClick={resend}>{busy ? 'Sending…' : 'Resend verification email'}</button><p className="muted" style={{ marginTop: '1rem' }}><Link href="/dashboard">Continue to dashboard</Link></p></> : state === 'ok' ? <><h2>Email verified</h2><p>Thanks. Your email address is confirmed.</p><Link className="btn primary" href="/dashboard">Continue</Link></> : <><h2>Link problem</h2><p className="err">{state}</p><Link className="btn" href="/dashboard">Go to dashboard</Link></>}</div></Shell>;
}
