import Link from 'next/link';
import { getCategories, getConfig, getFacts, getRegisteredLearnerCount, listCourses } from '@/server/data';
import { CourseCard, courseCover, Img, Stars } from '@/components/bits';
import HeroVideo from '@/components/HeroVideo';
import Animate from '@/components/Animate';
import MotionStats from '@/components/MotionStats';

export const dynamic = 'force-dynamic';

interface HomepageReview { name: string; country?: string; rating: number; text: string }
function isHomepageReview(v: unknown): v is HomepageReview {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.name === 'string' && !!r.name.trim()
    && typeof r.rating === 'number' && r.rating >= 1 && r.rating <= 5
    && typeof r.text === 'string' && !!r.text.trim()
    && !/replace with a genuine learner review/i.test(r.text);
}

const CATEGORY_COVERS: { match: RegExp; src: string }[] = [
  { match: /business|money|finance|entrepreneur/i, src: '/categories/business.webp' },
  { match: /technology|programming|computer|coding/i, src: '/categories/technology.webp' },
  { match: /farm|agriculture|permaculture/i, src: '/categories/farming.webp' },
  { match: /language/i, src: '/categories/languages.webp' },
];

const INSIGHT_IMAGES = [
  { src: '/insights/study-time.png', alt: 'Calendar and clock for building a study routine' },
  { src: '/insights/achievement.png', alt: 'Graduation cap, certificate and trophy' },
];

function categoryCover(name: string, fallback?: string | null) {
  return CATEGORY_COVERS.find(({ match }) => match.test(name))?.src ?? fallback;
}

const CheckIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
);

const FAQ_ITEMS = [
  { q: 'How do I register?', a: 'Click "Sign up free", enter your name, email, country and WhatsApp number, then verify your email address. Registration is free.' },
  { q: 'How do courses work?', a: 'Each course contains lessons — video, text or eBook format. Work through them at your own pace. Complete all lessons to earn your certificate.' },
  { q: 'How do eBooks work?', a: 'eBooks are structured PDF lessons with a table of contents, page-by-page reading, and section knowledge checks. A contents preview is available before activation.' },
  { q: 'How do I earn a certificate?', a: 'Complete every lesson in a course and meet the course requirements. Your certificate is generated automatically and is verifiable online.' },
  { q: 'How are certificates verified?', a: 'Each certificate has a unique code. Anyone can verify it at slearning-one.vercel.app/certificate/[code].' },
  { q: 'How do rewards work?', a: 'Eligible learners can earn rewards after completing qualifying courses. Rewards are credited to your account balance and can be withdrawn via mobile money or bank transfer. Eligibility rules apply.' },
  { q: 'Which countries are supported?', a: 'S Learning currently supports Ghana (GHS) and Nigeria (NGN). Payment options vary by country.' },
];

export default async function Landing() {
  const [cfg, facts, cats, pop, learnerCount] = await Promise.all([
    getConfig(), getFacts(), getCategories(),
    listCourses({ sort: 'popular', limit: 4 }),
    getRegisteredLearnerCount(),
  ]);
  const s = cfg.site;
  const reviews = (Array.isArray(cfg.reviews) ? cfg.reviews : []).filter(isHomepageReview);
  const visibleCategories = cats.filter(c => c.count > 0).slice(0, 6);
  const visibleFacts = facts.filter(f =>
    f.title.trim() && f.body.trim() &&
    !/\b(?:replace this|placeholder text)\b/i.test(`${f.title} ${f.body}`)
  );

  const stats: { value: string; label: string }[] = [
    ...(learnerCount > 0 ? [{ value: learnerCount.toLocaleString() + '+', label: 'Registered learners' }] : []),
    ...(pop.total > 0 ? [{ value: pop.total.toLocaleString() + '+', label: 'Published courses' }] : []),
    ...(cfg.countries.length > 0 ? [{ value: String(cfg.countries.length), label: 'Countries supported' }] : []),
    { value: '100%', label: 'Verifiable certificates' },
  ];

  return (
    <>
      {/* ── HERO ── */}
      <section className="sl-hero">
        <div className="wrap sl-hero-inner">
          <div className="sl-hero-text">
            <Animate>
              <p className="sl-eyebrow">LEARN · GROW · ACHIEVE</p>
            </Animate>
            <Animate delay={60}>
              <h1 className="sl-h1">
                Learn New Skills.<br />
                Build Your Future.
              </h1>
            </Animate>
            <Animate delay={120}>
              <p className="sl-hero-desc">
                Explore practical eBooks and professional courses, earn verifiable certificates and unlock opportunities to grow your knowledge and skills.
              </p>
            </Animate>
            <Animate delay={180}>
              <div className="sl-hero-ctas">
                <Link className="btn primary sl-btn-primary" href="/courses">Explore Courses</Link>
                <a className="btn sl-btn-ghost" href="#how">How It Works</a>
              </div>
            </Animate>
            <Animate delay={240}>
              <ul className="sl-trust-list">
                <li><CheckIcon /><span>Practical learning resources</span></li>
                <li><CheckIcon /><span>Verifiable certificates</span></li>
                <li><CheckIcon /><span>Rewards for eligible learners</span></li>
              </ul>
            </Animate>
          </div>
          <Animate delay={80} className="sl-hero-video">
            <HeroVideo url={s.video_url} poster={s.video_poster} />
          </Animate>
        </div>
      </section>

      {/* ── STATS ── */}
      {stats.length > 0 && (
        <section className="sl-stats-bar">
          <div className="wrap sl-stats-inner">
            <MotionStats stats={stats} />
          </div>
        </section>
      )}

      {/* ── COURSES ── */}
      {pop.items.length > 0 && (
        <section className="sl-section" id="courses">
          <div className="wrap">
            <div className="sl-section-head">
              <Animate>
                <p className="sl-label">Course catalogue</p>
                <h2 className="sl-h2">Explore Learning Opportunities</h2>
                <p className="sl-section-desc">Discover courses and resources designed to help you build practical knowledge and develop new skills.</p>
              </Animate>
              <Animate><Link href="/courses" className="btn sl-btn-outline">View all courses →</Link></Animate>
            </div>
            <div className="grid">
              {pop.items.map((c, i) => (
                <Animate key={c.id} delay={i * 60}><CourseCard c={c} /></Animate>
              ))}
            </div>
            {visibleCategories.length > 0 && (
              <>
                <Animate style={{ marginTop: '2.5rem' }}>
                  <p className="sl-label">Browse by topic</p>
                  <h3 className="sl-h3">Course categories</h3>
                </Animate>
                <div className="grid" style={{ marginTop: '1rem' }}>
                  {visibleCategories.map((c, i) => (
                    <Animate key={c.id} delay={i * 50}>
                      <Link className="card flat sl-cat-card" href={`/courses?cat=${c.id}`}>
                        <Img src={categoryCover(c.name, c.thumbUrl)} alt={c.name} />
                        <div className="body">
                          <h4 style={{ margin: '0 0 4px', fontSize: '1rem' }}>{c.name}</h4>
                          <span className="tag">{c.count} course{c.count !== 1 ? 's' : ''}</span>
                        </div>
                      </Link>
                    </Animate>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* ── HOW IT WORKS ── */}
      <section className="sl-section sl-alt" id="how">
        <div className="wrap">
          <div className="sl-section-head sl-center">
            <Animate>
              <p className="sl-label">How it works</p>
              <h2 className="sl-h2">Start Learning in Four Steps</h2>
              <p className="sl-section-desc">No experience needed. Sign up today and start your first course in minutes.</p>
            </Animate>
          </div>
          <div className="sl-steps">
            {[
              { n: '01', title: 'Create your account', desc: 'Sign up free with your name, country and WhatsApp number. No credit card required.', icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8' },
              { n: '02', title: 'Explore courses and eBooks', desc: 'Browse the catalogue, preview course contents and start learning at your own pace.', icon: 'M4 5.5c3.5-1.1 6.8-.5 10 1.5v14c-3.2-2-6.5-2.6-10-1.5v-14Zm16 0c-3.5-1.1-6.8-.5-10 1.5v14c3.2-2 6.5-2.6 10-1.5v-14Z' },
              { n: '03', title: 'Complete sections and assessments', desc: 'Work through lessons, pass knowledge checks and track your progress as you go.', icon: 'M9 11l3 3L22 4 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11' },
              { n: '04', title: 'Earn certificates and rewards', desc: 'Complete a course to earn a verifiable certificate. Eligible learners can also earn rewards.', icon: 'M12 15l-2 5 2-1 2 1-2-5 M8.5 8.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 0 0-7 0 M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z' },
            ].map((step, i) => (
              <Animate key={step.n} delay={i * 80} className="sl-step">
                <div className="sl-step-num">{step.n}</div>
                <div className="sl-step-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={step.icon} /></svg>
                </div>
                <h3 className="sl-step-title">{step.title}</h3>
                <p className="sl-step-desc">{step.desc}</p>
              </Animate>
            ))}
          </div>
          <Animate delay={200} className="sl-center" style={{ marginTop: '2.5rem' }}>
            <Link className="btn primary sl-btn-primary" href="/signup">Create free account →</Link>
          </Animate>
        </div>
      </section>

      {/* ── CERTIFICATES AND REWARDS ── */}
      <section className="sl-section" id="why">
        <div className="wrap">
          <div className="sl-cert-grid">
            <Animate className="sl-cert-text">
              <p className="sl-label">Certificates and rewards</p>
              <h2 className="sl-h2">Recognised Learning Outcomes</h2>
              <p className="sl-section-desc">Every completed course earns you a verifiable certificate. Eligible learners on qualifying courses can also earn rewards.</p>
              <ul className="sl-check-list">
                <li><CheckIcon /><span>Verifiable certificate for every completed course</span></li>
                <li><CheckIcon /><span>Unique certificate code — verifiable by anyone online</span></li>
                <li><CheckIcon /><span>Structured learning with section knowledge checks</span></li>
                <li><CheckIcon /><span>Rewards available for eligible learners on qualifying courses</span></li>
                <li><CheckIcon /><span>Withdraw earnings via mobile money or bank transfer</span></li>
              </ul>
              <p className="sl-disclaimer">Rewards are subject to eligibility and verification. Not all courses are reward-eligible. Withdrawal times depend on payment providers.</p>
              <div className="sl-hero-ctas" style={{ marginTop: '1.5rem' }}>
                <Link className="btn primary sl-btn-primary" href="/signup">Get started</Link>
                <Link className="btn sl-btn-outline" href="/faq">Learn more</Link>
              </div>
            </Animate>
            <Animate delay={100} className="sl-cert-preview">
              <div className="sl-cert-card">
                <div className="sl-cert-card-head">
                  <span className="sl-cert-badge">✓ Certificate of Completion</span>
                </div>
                <div className="sl-cert-card-body">
                  <p className="sl-cert-label">This certifies that</p>
                  <p className="sl-cert-name">Your Name Here</p>
                  <p className="sl-cert-label">has successfully completed</p>
                  <p className="sl-cert-course">Course Title</p>
                  <div className="sl-cert-divider" />
                  <div className="sl-cert-footer">
                    <div><span className="sl-cert-label">Issued by</span><b>S Learning</b></div>
                    <div><span className="sl-cert-label">Verified</span><b>Online</b></div>
                  </div>
                </div>
              </div>
            </Animate>
          </div>
        </div>
      </section>

      {/* ── WHY CHOOSE US ── */}
      <section className="sl-section sl-alt">
        <div className="wrap">
          <div className="sl-section-head sl-center">
            <Animate>
              <p className="sl-label">Why S Learning</p>
              <h2 className="sl-h2">Built for African Learners</h2>
              <p className="sl-section-desc">Everything you need to grow your skills — designed for Ghana and Nigeria.</p>
            </Animate>
          </div>
          <div className="sl-features">
            {[
              { icon: 'M4 4h16v16H4z M8 8h8 M8 12h5 M8 16h3', title: 'Practical Courses', desc: 'Courses and eBooks focused on real, applicable knowledge you can use immediately.' },
              { icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', title: 'Secure Platform', desc: 'Your account, payments and earnings are protected with industry-standard security.' },
              { icon: 'M7 2h10v20H7z M11 18h2', title: 'Mobile Friendly', desc: 'Learn from your phone with a platform designed for smaller screens and slower connections.' },
              { icon: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M23 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75', title: 'Referral Programme', desc: 'Invite friends and earn a bonus when they activate their accounts. Eligibility rules apply.' },
              { icon: 'M3 10h18 M5 10V6l7-3 7 3v4 M5 10v9 M19 10v9', title: 'Local Payments', desc: 'Pay via mobile money or bank transfer — whatever works best in your country.' },
              { icon: 'M12 3v18 M17 7.5c0-1.4-2.2-2.5-5-2.5S7 6.1 7 7.5 9.2 10 12 10s5 1.1 5 2.5-2.2 2.5-5 2.5-5-1.1-5-2.5', title: 'Flexible Learning', desc: 'No deadlines, no pressure. Learn at your own pace and revisit content whenever you need.' },
            ].map((f, i) => (
              <Animate key={f.title} delay={i * 60} className="sl-feature">
                <div className="sl-feature-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={f.icon} /></svg>
                </div>
                <h3 className="sl-feature-title">{f.title}</h3>
                <p className="sl-feature-desc">{f.desc}</p>
              </Animate>
            ))}
          </div>
        </div>
      </section>

      {/* ── TESTIMONIALS ── */}
      {reviews.length > 0 && (
        <section className="sl-section" id="reviews">
          <div className="wrap">
            <div className="sl-section-head sl-center">
              <Animate>
                <p className="sl-label">Testimonials</p>
                <h2 className="sl-h2">What Learners Say</h2>
              </Animate>
            </div>
            <div className="grid">
              {reviews.map((r, i) => (
                <Animate key={i} delay={i * 70} className="sl-review">
                  <Stars r={r.rating} />
                  <p className="sl-review-text">&ldquo;{r.text}&rdquo;</p>
                  <div className="sl-reviewer">
                    <span className="sl-reviewer-av">{r.name.charAt(0).toUpperCase()}</span>
                    <div>
                      <b className="sl-reviewer-name">{r.name}</b>
                      {r.country && <span className="sl-reviewer-country">{r.country}</span>}
                    </div>
                  </div>
                </Animate>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ── DID YOU KNOW ── */}
      {visibleFacts.length > 0 && (
        <section className="sl-section sl-alt">
          <div className="wrap">
            <Animate>
              <p className="sl-label">Insights</p>
              <h2 className="sl-h2">Did You Know?</h2>
            </Animate>
            <div className="facts" style={{ marginTop: '1.5rem' }}>
              {visibleFacts.map((f, i) => (
                <Animate key={f.id} delay={i * 70} style={{ display: 'contents' }}>
                  <div className="card flat">
                    <Img
                      src={INSIGHT_IMAGES[i]?.src ?? f.imageUrl}
                      alt={INSIGHT_IMAGES[i]?.alt ?? 'Insight illustration'}
                    />
                    <div className="body">
                      <h3>{f.title}</h3>
                      <p className="muted">{f.body}</p>
                      <Link className="btn sm" href={f.linkUrl || '/courses'}>Discover more →</Link>
                    </div>
                  </div>
                </Animate>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ── FAQ ── */}
      <section className="sl-section" id="faq">
        <div className="wrap sl-faq-wrap">
          <Animate>
            <p className="sl-label">FAQ</p>
            <h2 className="sl-h2">Frequently Asked Questions</h2>
            <p className="sl-section-desc">Everything you need to know about S Learning.</p>
          </Animate>
          <div className="sl-faq-list">
            {FAQ_ITEMS.map((item, i) => (
              <Animate key={i} delay={i * 40} className="sl-faq-item">
                <details className="sl-faq-details">
                  <summary className="sl-faq-q">{item.q}</summary>
                  <p className="sl-faq-a">{item.a}</p>
                </details>
              </Animate>
            ))}
          </div>
          <Animate delay={100} style={{ marginTop: '1.5rem' }}>
            <Link href="/faq" className="btn sl-btn-outline">View all FAQs →</Link>
          </Animate>
        </div>
      </section>

      {/* ── FINAL CTA ── */}
      <section className="sl-cta-section">
        <div className="wrap sl-cta-inner">
          <Animate>
            <p className="sl-cta-eyebrow">Join thousands of learners</p>
            <h2 className="sl-cta-h2">Your Next Opportunity Starts With Learning.</h2>
            <p className="sl-cta-desc">Take the next step towards building your knowledge, skills and future.</p>
            <div className="sl-hero-ctas" style={{ justifyContent: 'center' }}>
              <Link className="btn sl-cta-btn-primary" href="/signup">Start Learning Today</Link>
              {s.whatsapp_url && (
                <a className="btn sl-cta-btn-ghost" href={s.whatsapp_url} target="_blank" rel="noopener noreferrer">
                  Join WhatsApp
                </a>
              )}
            </div>
          </Animate>
        </div>
      </section>
    </>
  );
}
