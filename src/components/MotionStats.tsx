'use client';
import { useEffect, useRef, useState } from 'react';
import { useInView, useReducedMotion } from 'framer-motion';

function parseNum(val: string): { num: number; suffix: string; prefix: string } {
  const prefix = val.startsWith('$') ? '$' : '';
  const clean = val.replace(/[^0-9.%+k]/gi, '');
  const suffix = val.replace(/[0-9.$]/g, '').trim();
  return { num: parseFloat(clean) || 0, suffix, prefix };
}

function Counter({ value }: { value: string }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const [display, setDisplay] = useState('0');
  const { num, suffix, prefix } = parseNum(value);

  useEffect(() => {
    if (!inView || reduced) { setDisplay(value); return; }
    const duration = 1400;
    const start = performance.now();
    const raf = (now: number) => {
      const p = Math.min((now - start) / duration, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      const cur = Math.round(ease * num);
      setDisplay(`${prefix}${cur.toLocaleString()}${suffix}`);
      if (p < 1) requestAnimationFrame(raf);
    };
    requestAnimationFrame(raf);
  }, [inView, num, suffix, prefix, value, reduced]);

  return <span ref={ref}>{display}</span>;
}

export default function MotionStats({ stats }: { stats: { value: string; label: string }[] }) {
  return (
    <>
      {stats.map((st, i) => (
        <div key={st.label} className="sl-stat" style={{ animationDelay: `${i * 80}ms` }}>
          <b><Counter value={st.value} /></b>
          <span>{st.label}</span>
        </div>
      ))}
    </>
  );
}
