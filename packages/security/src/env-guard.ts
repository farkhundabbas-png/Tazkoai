const INSECURE_DEFAULTS = [
  'dev-only-change-in-production',
  'dev-only-session-secret',
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'TazkoDemo!2026',
  'changeme',
  'secret',
];

export interface EnvValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Strict startup environment guard.
 * In production (NODE_ENV=production), rejects insecure defaults, weak secrets,
 * demo seed flags, or missing mandatory configuration.
 */
export function validateRuntimeEnvironment(env: Record<string, string | undefined>): EnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const isProd = env.NODE_ENV === 'production';

  if (!env.DATABASE_URL) {
    errors.push('DATABASE_URL is required');
  }

  const sessionSecret = env.SESSION_SECRET ?? '';
  const encKey = env.ENCRYPTION_KEY ?? '';

  const isInsecureSession =
    sessionSecret.length < 32 || INSECURE_DEFAULTS.some((d) => sessionSecret.toLowerCase().includes(d.toLowerCase()));
  const isInsecureEncKey =
    encKey.length < 32 || INSECURE_DEFAULTS.some((d) => encKey.toLowerCase().includes(d.toLowerCase()));

  if (isProd) {
    if (isInsecureSession) {
      errors.push('Production SESSION_SECRET must be a strong random string (>= 32 chars) and not a development default');
    }
    if (isInsecureEncKey) {
      errors.push('Production ENCRYPTION_KEY must be a strong 32-byte hex/random key and not a development default');
    }
    if (env.COOKIE_SECURE !== 'true') {
      errors.push('Production COOKIE_SECURE must be set to "true" (HTTPS required)');
    }
    if (env.ENABLE_DEMO_SEED === 'true') {
      errors.push('ENABLE_DEMO_SEED cannot be enabled in production');
    }
    if (!env.CORS_ORIGIN || env.CORS_ORIGIN.includes('localhost')) {
      errors.push('Production CORS_ORIGIN must specify production HTTPS origin(s), not localhost');
    }
  } else {
    if (isInsecureSession) warnings.push('Using development SESSION_SECRET (not permitted in NODE_ENV=production)');
    if (isInsecureEncKey) warnings.push('Using development ENCRYPTION_KEY (not permitted in NODE_ENV=production)');
  }

  return { ok: errors.length === 0, errors, warnings };
}
