import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'TAZKO Shop Direct Ordering',
  robots: { index: false, follow: false },
};

export default function ShopLayout({ children }: { children: ReactNode }) {
  return children;
}
