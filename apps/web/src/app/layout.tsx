import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'TAZKO — AI Communication Chief of Staff & Adaptive Business OS',
  description: 'Unified Omnichannel Inbox, 25-Language AI Chief of Staff, Voice-to-Bill Commerce, Rider Proof & Udhaar Khata',
  manifest: '/manifest.json',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var k='tazko_early_chunk_reload_v2';function r(m){m=String(m||'');if(m.indexOf('ChunkLoadError')===-1&&m.indexOf('Loading chunk')===-1&&m.indexOf('Failed to fetch dynamically imported module')===-1&&m.indexOf('CSS_CHUNK_LOAD_FAILED')===-1)return;if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,String(Date.now()));if('caches'in window){caches.keys().then(function(ks){return Promise.all(ks.map(function(c){return caches.delete(c)}))}).finally(function(){location.reload()})}else{location.reload()}}window.addEventListener('error',function(e){r(e&&(e.message||(e.error&&e.error.message)))});window.addEventListener('unhandledrejection',function(e){var x=e&&e.reason;r(typeof x==='string'?x:x&&x.message)})}catch(_){}})();`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
