'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            retry: 1,
          },
        },
      }),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isLocalhost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]';

    // On localhost, unregister any stale Service Workers & caches so rebuilt Next.js chunks never 404.
    if ('serviceWorker' in navigator) {
      if (isLocalhost) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
        if ('caches' in window) {
          window.caches
            .keys()
            .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
            .catch(() => {});
        }
      } else {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
    }

    // Automatic single-shot recovery if a browser tab holds stale Next.js chunk hashes after a rebuild.
    const triggerChunkRecovery = (message: string) => {
      const m = message || '';
      if (
        !m.includes('ChunkLoadError') &&
        !m.includes('Loading chunk') &&
        !m.includes('Failed to fetch dynamically imported module') &&
        !m.includes('Importing a module script failed')
      ) {
        return;
      }
      const key = 'tazko_auto_chunk_reload_v1';
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, String(Date.now()));
      const cachesApi = 'caches' in window ? window.caches : undefined;
      if (cachesApi) {
        cachesApi
          .keys()
          .then((keys) => Promise.all(keys.map((k) => cachesApi.delete(k))))
          .finally(() => window.location.reload());
      } else {
        window.location.reload();
      }
    };

    const onError = (event: ErrorEvent) => {
      triggerChunkRecovery(event.message || event.error?.message || '');
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = typeof reason === 'string' ? reason : reason?.message || '';
      triggerChunkRecovery(msg);
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
