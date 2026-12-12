'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', background: '#f8fafc', color: '#0f172a' }}>
        <div
          style={{
            maxWidth: '28rem',
            margin: '4rem auto',
            padding: '1.5rem',
            borderRadius: '1rem',
            border: '1px solid #e2e8f0',
            background: '#ffffff',
          }}
        >
          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.125rem', fontWeight: 800 }}>TAZKO Application Recovery</h2>
          <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: '#475569' }}>
            {error?.message || 'A client error occurred. Reloading will fetch the latest updated version.'}
          </p>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '0.5rem 1rem',
                borderRadius: '0.75rem',
                border: 'none',
                background: '#4f46e5',
                color: '#fff',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: '0.5rem 1rem',
                borderRadius: '0.75rem',
                border: '1px solid #cbd5e1',
                background: '#fff',
                color: '#0f172a',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Retry
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
