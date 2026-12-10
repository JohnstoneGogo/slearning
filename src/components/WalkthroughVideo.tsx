'use client';

export default function WalkthroughVideo({ url, poster }: { url?: string; poster?: string }) {
  if (!url) {
    return (
      <div className="vframe" role="img" aria-label="Slearning walkthrough video coming soon">
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: '1.5rem', textAlign: 'center', color: '#fff', background: 'linear-gradient(135deg, rgba(16,35,63,.82), rgba(11,138,95,.82))' }}>
          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: '1.1rem' }}>Walkthrough video coming soon</p>
            <p style={{ margin: '.5rem 0 0', opacity: .85, fontSize: '.95rem' }}>A short tour of the Slearning experience will be added here.</p>
          </div>
        </div>
      </div>
    );
  }
  const youtube = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]+)/);
  const vimeo = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  const embedUrl = youtube
    ? `https://www.youtube.com/embed/${youtube[1]}`
    : vimeo
      ? `https://player.vimeo.com/video/${vimeo[1]}`
      : /\/embed\//.test(url)
        ? url
        : null;
  return (
    <div className="vframe">
      {embedUrl
        ? <iframe src={embedUrl} allow="fullscreen; picture-in-picture" title="Slearning website walkthrough" />
        : <video controls playsInline preload="metadata" poster={poster || undefined} aria-label="See how Slearning works">
            <source src={url} />
            Your browser does not support the video tag.
          </video>
      }
    </div>
  );
}
