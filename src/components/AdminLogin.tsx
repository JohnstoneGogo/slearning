'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { api, errMsg } from '@/lib/api';
import { supabaseBrowser } from '@/lib/supabase-browser';

export default function AdminLogin() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  useEffect(() => {
    fetch('/api/v1/me', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null)
      .then(u => { if (u?.role === 'admin') router.replace('/admin'); })
      .catch(() => {});
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      if (!challengeId) {
        const result = await api<{ needs_otp: boolean; challenge_id: string }>('/auth/login', {
          body: { identifier, password },
        });
        setChallengeId(result.challenge_id);
        return;
      }

      const { session } = await api<{ session: { access_token: string; refresh_token: string } }>('/auth/otp/verify', {
        body: { challenge_id: challengeId, code },
      });
      const { error: sessionError } = await supabaseBrowser().auth.setSession(session);
      if (sessionError) throw sessionError;
      const user = await api<{ role: string }>('/me');
      if (user.role !== 'admin') {
        await api('/auth/logout', { method: 'POST', body: {} });
        await supabaseBrowser().auth.signOut({ scope: 'local' });
        throw new Error('Access denied. Admin accounts only.');
      }
      router.replace('/admin');
    } catch (error) {
      setErr(errMsg(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
      <form onSubmit={submit} className="card formcard" style={{ width: '100%', maxWidth: 380 }}>
        <h2 style={{ marginBottom: '1.5rem' }}>{challengeId ? 'Check your email' : 'Admin sign in'}</h2>
        {challengeId ? <>
          <p className="muted">Enter the 6-digit code sent to your email to finish signing in.</p>
          <label>Login code
            <input value={code} onChange={e => setCode(e.target.value)} required minLength={6} maxLength={6} inputMode="numeric" autoComplete="one-time-code" autoFocus />
          </label>
          <button type="button" className="btn" onClick={() => { setChallengeId(''); setCode(''); setErr(''); }}>Back to sign in</button>
        </> : <>
          <label>Username or email
            <input value={identifier} onChange={e => setIdentifier(e.target.value)} required autoComplete="username" autoFocus />
          </label>
          <label>Password
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" />
          </label>
        </>}
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Please wait…' : challengeId ? 'Verify code' : 'Continue'}</button>
      </form>
    </div>
  );
}
