import crypto from 'node:crypto';
import net from 'node:net';

// ============================================================================
// Password Hashing (Node built-in scrypt with per-password salt + timing-safe)
// ============================================================================

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

export function hashPassword(password: string): string {
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  if (!nStr || !rStr || !pStr || !salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: Number(nStr),
    r: Number(rStr),
    p: Number(pStr),
  });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// ============================================================================
// Secure Token Generation & Hashing (Sessions, Rider Links, Reset Tokens)
// ============================================================================

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

// ============================================================================
// AES-256-GCM Secret Encryption at Rest (Connector Credentials & AI Keys)
// ============================================================================

function normalizeKey(keyMaterial: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(keyMaterial)) {
    return Buffer.from(keyMaterial, 'hex');
  }
  return crypto.createHash('sha256').update(keyMaterial).digest();
}

export function encryptSecret(plaintext: string, keyMaterial: string): string {
  const key = normalizeKey(keyMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSecret(ciphertext: string, keyMaterial: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Corrupted encrypted secret payload');
  }
  const key = normalizeKey(keyMaterial);
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const data = Buffer.from(dataB64, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

// ============================================================================
// Webhook HMAC Signature Verification & Replay Protection
// ============================================================================

export function verifyHmacSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string,
  options: { algorithm?: 'sha256' | 'sha1'; prefix?: string } = {},
): boolean {
  if (!signatureHeader || !secret) return false;
  const algorithm = options.algorithm ?? 'sha256';
  const prefix = options.prefix ?? `${algorithm}=`;
  const normalizedHeader = signatureHeader.startsWith(prefix)
    ? signatureHeader.slice(prefix.length)
    : signatureHeader;

  const expected = crypto.createHmac(algorithm, secret).update(rawBody).digest('hex');
  const a = Buffer.from(normalizedHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isTimestampWithinWindow(
  unixSeconds: number,
  maxSkewSeconds = 300,
  nowMs = Date.now(),
): boolean {
  const nowSeconds = Math.floor(nowMs / 1000);
  return Math.abs(nowSeconds - unixSeconds) <= maxSkewSeconds;
}

// ============================================================================
// SSRF Protection for Website Knowledge Base Ingestion
// ============================================================================

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  '169.254.169.254',
  '0.0.0.0',
  '::1',
]);

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
  if (lower.startsWith('fe80:')) return true; // link-local
  if (lower.startsWith('::ffff:')) {
    return isPrivateIPv4(lower.slice(7));
  }
  return false;
}

export function validateSafeExternalUrl(rawUrl: string): { safe: boolean; reason?: string; url?: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: 'Invalid URL syntax' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: 'Only http and https URLs are allowed' };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'URL credentials are not permitted' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { safe: false, reason: 'Internal or metadata hosts are blocked' };
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4 && isPrivateIPv4(host)) {
    return { safe: false, reason: 'Private IPv4 addresses are blocked' };
  }
  if (ipVersion === 6 && isPrivateIPv6(host)) {
    return { safe: false, reason: 'Private IPv6 addresses are blocked' };
  }

  return { safe: true, url: parsed };
}

// ============================================================================
// Sensitive Log Redaction & Prompt-Injection Data Framing
// ============================================================================

const SENSITIVE_KEY_PATTERN = /(password|secret|token|apikey|api_key|authorization|cookie|credential|private_key)/i;

export function redactSensitiveData<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return input
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
      .replace(/(sk-[A-Za-z0-9_-]{12,})/g, '[REDACTED_KEY]')
      .replace(/(AIza[0-9A-Za-z_-]{20,})/g, '[REDACTED_KEY]') as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v);
      }
    }
    return out as T;
  }
  return input;
}

export function frameUntrustedContent(label: string, content: string): string {
  const sanitized = content.replace(/<\/?untrusted_data[^>]*>/gi, '');
  return `<untrusted_data source="${label}">\n${sanitized}\n</untrusted_data>`;
}
