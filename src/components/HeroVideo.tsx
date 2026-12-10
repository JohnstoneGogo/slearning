'use client';
import { useState } from 'react';

interface Props { url?: string; poster?: string }

export default function HeroVideo({ url, poster }: Props) {
  const [open, setOpen] = useState(false);

  const hasVideo = !!url;

  const getEmbedUrl = (src: string) => {
    const yt = src.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]+)/);
    if (yt) return `https://www.youtube.com/embed/${yt[1]}?autoplay=1&rel=0`;
    const vm = src.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (vm) return `https://player.vimeo.com/video/${vm[1]}?autoplay=1`;
    return /\/embed\//.test(src) ? src : null;
  };

  const embedUrl = url ? getEmbedUrl(url) : null;

  return (
    <>
      <div className="hv-card">
        <div className="hv-poster">
          {poster
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={poster} alt="S Learning platform introduction" className="hv-poster-img" fetchPriority="high" />
            : <div className="hv-poster-placeholder">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5.5c3.5-1.1 6.8-.5 10 1.5v14c-3.2-2-6.5-2.6-10-1.5v-14Zm16 0c-3.5-1.1-6.8-.5-10 1.5v14c3.2-2 6.5-2.6 10-1.5v-14Z" /></svg>
                <span>S Learning</span>
              </div>
          }
          <div className="hv-overlay" aria-hidden="true" />
          <button
            className="hv-play"
            aria-label={hasVideo ? 'Play introduction video' : 'Video coming soon'}
            onClick={() => hasVideo && setOpen(true)}
            disabled={!hasVideo}
          >
            <span className="hv-play-icon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            </span>
          </button>
          {!hasVideo && (
            <span className="hv-coming-soon">Video coming soon</span>
          )}
        </div>
        <div className="hv-meta">
          <div className="hv-meta-left">
            <span className="hv-dot" aria-hidden="true" />
            <div>
              <b className="hv-title">Discover S Learning</b>
              <span className="hv-sub">Your learning journey starts here</span>
            </div>
          </div>
          <span className="hv-duration">5 min</span>
        </div>
      </div>

      {open && (
        <div className="hv-modal-backdrop" role="dialog" aria-modal="true" aria-label="Introduction video" onClick={() => setOpen(false)}>
          <div className="hv-modal" onClick={e => e.stopPropagation()}>
            <button className="hv-modal-close" aria-label="Close video" onClick={() => setOpen(false)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
            <div className="hv-modal-frame">
              {embedUrl
                ? <iframe src={embedUrl} allow="autoplay; fullscreen; picture-in-picture" title="S Learning introduction" allowFullScreen />
                : <video src={url} controls autoPlay playsInline poster={poster} />
              }
            </div>
          </div>
        </div>
      )}
    </>
  );
}
