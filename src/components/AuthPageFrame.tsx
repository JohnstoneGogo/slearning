import Link from 'next/link';
import { LogoMark } from './Logo';

export default function AuthPageFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <header className="auth-page-header">
        <Link className="auth-page-brand" href="/" aria-label="S Learning home">
          <LogoMark size={34} />
          <span>S Learning</span>
        </Link>
      </header>
      <div className="auth-page-main">
        <aside className="auth-page-intro">
          <p className="auth-page-eyebrow">Practical learning, built around you</p>
          <h1>Learn at your pace. Grow with confidence.</h1>
          <p className="auth-page-description">
            Explore useful courses and eBooks, build skills step by step, and earn certificates you can share.
          </p>
          <ul className="auth-page-benefits">
            <li><span>01</span> Learn with practical courses and eBooks</li>
            <li><span>02</span> Study on your schedule, from any device</li>
            <li><span>03</span> Earn verifiable course certificates</li>
          </ul>
        </aside>
        <div className="auth-page-form">{children}</div>
      </div>
      <div className="auth-page-note">A learning community for Ghana and Nigeria</div>
    </div>
  );
}
