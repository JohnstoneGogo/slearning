import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getConfig } from '@/server/data';
import DownloadInstallButton from './DownloadInstallButton';
import styles from './download.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Download the app',
  description: 'Preview S Learning on mobile and add it to your device home screen.',
};

export default async function DownloadPage() {
  const config = await getConfig();
  const name = config.site.name || 'S Learning';

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={`${styles.wrap} ${styles.heroGrid}`}>
          <div className={styles.heroCopy}>
            <nav className={styles.breadcrumb} aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden="true">›</span>
              <span>Download the app</span>
            </nav>
            <p className={styles.eyebrow}>LEARN ON THE GO</p>
            <h1>Get {name} on this device.</h1>
            <p className={styles.intro}>
              Take a look at the mobile experience, then add {name} to your home screen with your browser. No app store download is needed.
            </p>
            <div className={styles.heroActions}>
              <DownloadInstallButton />
              <a className={styles.screenshotLink} href="#screenshots">See the screenshots</a>
            </div>
            <p className={styles.note}>Your browser will guide you through adding the web app to your device.</p>
          </div>
          <a className={styles.heroPreview} href="#screenshots" aria-label="See all eight S Learning mobile screens">
            <Image
              src="/download-app-mobile-preview.webp"
              alt="S Learning mobile interface previews showing Home, All Courses, Lesson, Quiz, Progress, Rewards, Profile, and Settings."
              width={1214}
              height={1295}
              priority
              className={styles.heroImage}
            />
          </a>
        </div>
      </section>

      <section id="screenshots" className={`${styles.wrap} ${styles.previews}`} aria-labelledby="mobile-preview-title">
        <div className={styles.sectionHeading}>
          <p className={styles.eyebrow}>MOBILE APP PREVIEW</p>
          <h2 id="mobile-preview-title">Explore the mobile interface</h2>
          <p>Home, courses, lessons, quizzes, progress, rewards, profile and settings — all in one mobile experience.</p>
        </div>
        <div className={styles.screenGrid}>
          {[
            {label:'Home',     col:0, row:0},
            {label:'Courses',  col:1, row:0},
            {label:'Lesson',   col:2, row:0},
            {label:'Quiz',     col:3, row:0},
            {label:'Progress', col:0, row:1},
            {label:'Rewards',  col:1, row:1},
            {label:'Profile',  col:2, row:1},
            {label:'Settings', col:3, row:1},
          ].map(({label, col, row}) => (
            <div key={label} className={styles.screenCard}>
              <div
                className={styles.screenImg}
                style={{
                  backgroundPosition: `${col * (100 / 3)}% ${row * 100}%`,
                }}
                role="img"
                aria-label={`${label} screen`}
              />
              <p className={styles.screenLabel}>{label}</p>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.installGuide} aria-labelledby="install-guide-title">
        <div className={styles.wrap}>
          <p className={styles.eyebrow}>ADD TO YOUR DEVICE</p>
          <h2 id="install-guide-title">Install from your browser</h2>
          <div className={styles.guideGrid}>
            <div>
              <strong>Android</strong>
              <p>Tap <b>Download app</b> above and confirm the install prompt. If it does not appear, open your browser menu and choose <b>Install app</b>.</p>
            </div>
            <div>
              <strong>iPhone or iPad</strong>
              <p>Open this page in Safari, tap <b>Share</b>, then choose <b>Add to Home Screen</b>.</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
