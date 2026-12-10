'use client';

import { usePathname } from 'next/navigation';

export default function ConditionalFooter({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  if (path === '/login' || path === '/signup') return null;
  return children;
}
