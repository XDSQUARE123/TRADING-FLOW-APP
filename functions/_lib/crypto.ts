const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * PBKDF2-HMAC-SHA256 Password Hashing (100,000 iterations + 16-byte CSPRNG salt).
 */
export async function hashPasswordPbkdf2(
  password: string,
  existingSaltB64?: string
): Promise<{ hash: string; salt: string }> {
  const saltBytes = existingSaltB64
    ? base64UrlToBytes(existingSaltB64)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    hash: bytesToBase64Url(new Uint8Array(derivedBits)),
    salt: bytesToBase64Url(saltBytes),
  };
}

export async function verifyPasswordPbkdf2(
  password: string,
  expectedHash: string,
  saltB64: string
): Promise<boolean> {
  const { hash } = await hashPasswordPbkdf2(password, saltB64);
  return timingSafeEqual(hash, expectedHash);
}

export interface JwtSessionPayload {
  sub: string;
  email: string;
  name: string;
  iat: number;
  exp: number;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Signs an HMAC-SHA256 JWT session token.
 */
export async function signSessionJwt(
  payload: Omit<JwtSessionPayload, 'iat' | 'exp'>,
  jwtSecret: string,
  ttlSec = 7 * 86_400
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: JwtSessionPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const bodyB64 = bytesToBase64Url(encoder.encode(JSON.stringify(fullPayload)));
  const signingInput = `${headerB64}.${bodyB64}`;

  const key = await importHmacKey(jwtSecret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

export async function verifySessionJwt(
  token: string,
  jwtSecret: string
): Promise<JwtSessionPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const signingInput = `${headerB64}.${bodyB64}`;

  try {
    const key = await importHmacKey(jwtSecret);
    const sigBytes = base64UrlToBytes(sigB64);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      encoder.encode(signingInput)
    );
    if (!valid) return null;

    const payload = JSON.parse(decoder.decode(base64UrlToBytes(bodyB64))) as JwtSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.exp || payload.exp < nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE_NAME = 'df_session';

export function buildSessionCookie(token: string, requestUrl: string, maxAgeSec = 7 * 86_400): string {
  const isSecure = requestUrl.startsWith('https://');
  const attrs = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearSessionCookie(requestUrl: string): string {
  return buildSessionCookie('', requestUrl, 0);
}

export function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    if (k === name) {
      return part.slice(eqIdx + 1).trim();
    }
  }
  return null;
}

/**
 * Derives a 256-bit AES-GCM key from ENCRYPTION_MASTER_KEY via SHA-256.
 */
async function deriveVaultAesKey(masterKey: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(masterKey));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * Encrypts apiKey and apiSecret with independent 96-bit CSPRNG nonces (zero nonce reuse).
 * Stores `${keyIvB64}:${secretIvB64}` in the `iv` column.
 */
export async function encryptBinanceCredentials(
  apiKey: string,
  apiSecret: string,
  masterKey: string
): Promise<{ apiKeyEnc: string; apiSecretEnc: string; iv: string }> {
  const aesKey = await deriveVaultAesKey(masterKey);
  const ivKey = crypto.getRandomValues(new Uint8Array(12));
  const ivSecret = crypto.getRandomValues(new Uint8Array(12));

  const [ctKey, ctSecret] = await Promise.all([
    crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivKey }, aesKey, encoder.encode(apiKey.trim())),
    crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: ivSecret },
      aesKey,
      encoder.encode(apiSecret.trim())
    ),
  ]);

  return {
    apiKeyEnc: bytesToBase64Url(new Uint8Array(ctKey)),
    apiSecretEnc: bytesToBase64Url(new Uint8Array(ctSecret)),
    iv: `${bytesToBase64Url(ivKey)}:${bytesToBase64Url(ivSecret)}`,
  };
}

export async function decryptBinanceCredentials(
  apiKeyEnc: string,
  apiSecretEnc: string,
  ivPair: string,
  masterKey: string
): Promise<{ apiKey: string; apiSecret: string }> {
  const [ivKeyB64, ivSecretB64] = ivPair.split(':');
  if (!ivKeyB64 || !ivSecretB64) {
    throw new Error('Malformed encryption IV record');
  }
  const aesKey = await deriveVaultAesKey(masterKey);
  const [ptKey, ptSecret] = await Promise.all([
    crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64UrlToBytes(ivKeyB64) as BufferSource },
      aesKey,
      base64UrlToBytes(apiKeyEnc) as BufferSource
    ),
    crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64UrlToBytes(ivSecretB64) as BufferSource },
      aesKey,
      base64UrlToBytes(apiSecretEnc) as BufferSource
    ),
  ]);

  return {
    apiKey: decoder.decode(ptKey),
    apiSecret: decoder.decode(ptSecret),
  };
}

export async function encryptSecretValue(
  plaintext: string,
  masterKey: string
): Promise<{ cipherText: string; iv: string }> {
  const aesKey = await deriveVaultAesKey(masterKey);
  const ivBytes = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes },
    aesKey,
    encoder.encode(plaintext.trim())
  );
  return {
    cipherText: bytesToBase64Url(new Uint8Array(ct)),
    iv: bytesToBase64Url(ivBytes),
  };
}

export async function decryptSecretValue(
  cipherText: string,
  ivB64: string,
  masterKey: string
): Promise<string> {
  if (!ivB64) {
    throw new Error('Malformed encryption IV record');
  }
  const aesKey = await deriveVaultAesKey(masterKey);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64UrlToBytes(ivB64) as BufferSource },
    aesKey,
    base64UrlToBytes(cipherText) as BufferSource
  );
  return decoder.decode(pt);
}

export function maskApiKey(apiKey: string): string {
  const clean = apiKey.trim();
  if (clean.length <= 8) return '****';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

/**
 * Signs a Binance REST query string with HMAC-SHA256 hex digest.
 */
export async function signBinanceQuery(queryString: string, apiSecret: string): Promise<string> {
  const key = await importHmacKey(apiSecret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(queryString));
  return bytesToHex(new Uint8Array(sig));
}
