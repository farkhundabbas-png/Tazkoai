import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'TAZKO Mutual Trust Passbook',
  robots: { index: false, follow: false },
};

export default function PassbookLayout({ children }: { children: ReactNode }) {
  return children;
}
