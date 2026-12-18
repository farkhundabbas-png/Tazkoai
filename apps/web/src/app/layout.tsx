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
            __html: `(function(){try{var k='tazko_early_chunk_reload_v3';function shouldReload(m){m=String(m||'');return m.indexOf('ChunkLoadError')!==-1||m.indexOf('Loading chunk')!==-1||m.indexOf('Failed to fetch dynamically imported module')!==-1||m.indexOf('CSS_CHUNK_LOAD_FAILED')!==-1||m.indexOf("reading 'call'")!==-1||m.indexOf("Unexpected token '<'")!==-1;}function doReload(){var prev=Number(sessionStorage.getItem(k)||0);if(prev&&Date.now()-prev<15000)return;sessionStorage.setItem(k,String(Date.now()));var tasks=[];if('serviceWorker'in navigator){tasks.push(navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))}).catch(function(){}));}if('caches'in window){tasks.push(caches.keys().then(function(ks){return Promise.all(ks.map(function(c){return caches.delete(c)}))}).catch(function(){}));}Promise.all(tasks).finally(function(){location.reload()});}window.addEventListener('error',function(e){var t=e&&e.target;if(t&&(t.tagName==='SCRIPT'||t.tagName==='LINK')){var src=t.src||t.href||'';if(src.indexOf('/_next/static/')!==-1){doReload();return;}}if(shouldReload(e&&(e.message||(e.error&&e.error.message))))doReload();},true);window.addEventListener('unhandledrejection',function(e){var x=e&&e.reason;if(shouldReload(typeof x==='string'?x:x&&x.message))doReload();});}catch(_){}})();`,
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
