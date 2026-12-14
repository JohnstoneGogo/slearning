'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, type Me } from '@/lib/api';
import { supabaseBrowser } from '@/lib/supabase-browser';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}
interface Auth {
  me: Me | null;
  loading: boolean;
  mounted: boolean;
  appInstalled: boolean;
  refresh: () => Promise<Me | null>;
  logout: () => Promise<void>;
  installApp: () => Promise<void>;
  toast: (m: string) => void;
}
const Ctx = createContext<Auth>({
  me: null,
  loading: true,
  mounted: false,
  appInstalled: false,
  refresh: async () => null,
  logout: async () => {},
  installApp: async () => {},
  toast: () => {},
});
export const useAuth = () => useContext(Ctx);

/** Redirects to /login when signed out. Returns the user once known. */
export function useRequireAuth() {
  const a = useAuth(), router = useRouter();
  useEffect(() => { if (!a.loading && !a.me) router.replace('/login'); }, [a.loading, a.me, router]);
  return a;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [loading, setLoading] = useState(true), [mounted, setMounted] = useState(false), [msg, setMsg] = useState(''), [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null), [appInstalled, setAppInstalled] = useState(false), router = useRouter();
  const refresh = useCallback(async () => { try { const u = await api<Me>('/me'); setMe(u); return u; } catch { setMe(null); return null; } finally { setLoading(false); } }, []);
  useEffect(() => { setMounted(true); void refresh(); }, [refresh]);
  useEffect(() => {
    setAppInstalled(window.matchMedia('(display-mode: standalone)').matches);
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => {
      setAppInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('/sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller) {
            // A new SW is waiting — prompt the user to reload
            setMsg('Update available. Reload to get the latest version.');
          }
        });
      });
    }).catch(error => console.error('Service worker registration failed:', error));
  }, []);
  const toast = useCallback((m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3500); }, []);
  const installApp = useCallback(async () => {
    if (appInstalled) {
      toast('S Learning is already installed on this device.');
      return;
    }
    if (!installPrompt) {
      toast('Use your browser menu to install S Learning or add it to your home screen.');
      return;
    }

    const prompt = installPrompt;
    setInstallPrompt(null);
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') setAppInstalled(true);
    } catch (error) {
      console.error('PWA install prompt failed:', error);
      toast('Could not open the install prompt. Use your browser menu to install S Learning.');
    }
  }, [appInstalled, installPrompt, toast]);
  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', body: {} });
    } finally {
      const { error } = await supabaseBrowser().auth.signOut({ scope: 'local' });
      setMe(null);
      window.location.href = '/';
      if (error) throw error;
    }
  }, []);
  return (
    <Ctx.Provider value={{ me, loading, mounted, appInstalled, refresh, logout, installApp, toast }}>
      {children}
      <div id="toast" className={msg ? 'on' : ''} role="status" aria-live="polite">{msg}</div>
    </Ctx.Provider>
  );
}
