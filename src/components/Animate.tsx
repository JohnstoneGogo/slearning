'use client';
import { motion, useReducedMotion } from 'framer-motion';

interface AnimateProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  style?: React.CSSProperties;
  from?: 'up' | 'left' | 'right' | 'scale';
}

export default function Animate({ children, className = '', delay = 0, style = {}, from = 'up' }: AnimateProps) {
  const reduced = useReducedMotion();

  const variants = {
    hidden: reduced ? { opacity: 0 } : {
      opacity: 0,
      y: from === 'up' ? 28 : 0,
      x: from === 'left' ? -28 : from === 'right' ? 28 : 0,
      scale: from === 'scale' ? 0.94 : 1,
    },
    visible: { opacity: 1, y: 0, x: 0, scale: 1 },
  };

  return (
    <motion.div
      className={className}
      style={style}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: reduced ? 0.15 : 0.55, delay: delay / 1000, ease: [0.22, 1, 0.36, 1] }}
      variants={variants}
    >
      {children}
    </motion.div>
  );
}
