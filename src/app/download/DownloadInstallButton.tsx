'use client';
import { useAuth } from '@/components/Providers';
import styles from './download.module.css';

export default function DownloadInstallButton() {
  const { appInstalled, installApp } = useAuth();

  return (
    <button
      className={styles.downloadButton}
      type="button"
      onClick={() => { void installApp(); }}
      disabled={appInstalled}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <path d="m7 10 5 5 5-5M12 15V3" />
      </svg>
      {appInstalled ? 'App already installed' : 'Download app'}
    </button>
  );
}
