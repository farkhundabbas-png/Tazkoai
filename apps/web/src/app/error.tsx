'use client';

import { useEffect } from 'react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const msg = String(error?.message ?? '');
    const isStaleChunk =
      error?.name === 'ChunkLoadError' ||
      /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);

    if (isStaleChunk && typeof window !== 'undefined') {
      const key = 'tazko_chunk_reload_at';
      const last = Number(sessionStorage.getItem(key) ?? '0');
      if (Date.now() - last > 10_000) {
        sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
      }
    }
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 text-slate-900">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-lg space-y-4">
        <div className="text-lg font-extrabold">TAZKO hit a temporary display error</div>
        <p className="text-xs text-slate-600 leading-relaxed">
          This usually happens right after a local server update when your browser still holds an older page script.
        </p>
        {error?.message && (
          <pre className="text-[11px] bg-slate-100 rounded-lg p-2.5 overflow-x-auto text-rose-700 whitespace-pre-wrap">
            {error.message}
          </pre>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
          >
            Reload TAZKO
          </button>
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold hover:bg-slate-50"
          >
            Try Again
          </button>
        </div>
      </div>
    </div>
  );
}
