'use client';

import { useEffect } from 'react';

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const msg = error?.message ?? '';
    if (
      typeof window !== 'undefined' &&
      (msg.includes('ChunkLoadError') || msg.includes('Loading chunk') || msg.includes('Failed to fetch dynamically imported module'))
    ) {
      const key = 'tazko_chunk_reload_once';
      if (!window.sessionStorage.getItem(key)) {
        window.sessionStorage.setItem(key, '1');
        window.location.reload();
      }
    }
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--bg-app)', color: 'var(--text-primary)' }}>
      <div className="tazko-card max-w-md w-full p-6 space-y-4 text-center shadow-lg">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-600 text-white flex items-center justify-center text-2xl font-bold">
          ⚡
        </div>
        <h2 className="text-lg font-extrabold">TAZKO Workspace Recovery</h2>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          The page encountered a temporary client interruption or updated build assets. Your workspace data and drafts are safely preserved in PostgreSQL.
        </p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
          >
            ↻ Retry View
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl border text-xs font-bold"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            Reload App
          </button>
        </div>
      </div>
    </div>
  );
}
