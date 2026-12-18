'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const msg = error?.message || '';
    if (
      msg.includes('ChunkLoadError') ||
      msg.includes('Loading chunk') ||
      msg.includes('Failed to fetch dynamically imported module')
    ) {
      const key = 'tazko_error_boundary_reload_v1';
      if (!window.sessionStorage.getItem(key)) {
        window.sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
      }
    }
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 text-slate-900">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4 text-center">
        <div className="text-3xl">⚡</div>
        <h2 className="text-lg font-extrabold">TAZKO recovered from a browser update</h2>
        <p className="text-xs text-slate-600">
          {error?.message
            ? `Error: ${error.message}`
            : 'A client-side rendering issue occurred. Reloading cleanly restores your workspace without data loss.'}
        </p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold hover:bg-slate-50"
          >
            Try Again
          </button>
          <button
            type="button"
            onClick={() => {
              window.sessionStorage.removeItem('tazko_error_boundary_reload_v1');
              window.location.reload();
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
          >
            Reload Workspace
          </button>
        </div>
      </div>
    </div>
  );
}
