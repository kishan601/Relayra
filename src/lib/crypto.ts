import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

/**
 * AES-256-GCM encryption for sensitive values at rest (e.g. TMS API keys).
 * Format: enc:v1:<iv b64>:<tag b64>:<ciphertext b64>. Without a secret,
 * values are stored as-is (dev only) and decryption is a no-op.
 */
const PREFIX = 'enc:v1:';

/**
 * Purpose-specific key derivation (key separation). The default context keeps the
 * original salt so existing TMS ciphertexts remain decryptable; other contexts
 * (e.g. 'ai-provider') derive an independent key from the same APP_SECRET.
 */
const MAX_DERIVED_KEYS = 16;
const derivedKeyCache = new Map<string, Buffer>();

function deriveKey(secret: string, context = 'tms'): Buffer {
  const cacheKey = createHash('sha256').update(context).update('\0').update(secret).digest('hex');
  const cached = derivedKeyCache.get(cacheKey);
  if (cached) return Buffer.from(cached);

  const salt = context === 'tms' ? 'relayra-at-rest' : `relayra-at-rest:${context}`;
  const key = scryptSync(secret, salt, 32);
  if (derivedKeyCache.size >= MAX_DERIVED_KEYS) {
    const oldest = derivedKeyCache.keys().next().value;
    if (oldest !== undefined) derivedKeyCache.delete(oldest);
  }
  derivedKeyCache.set(cacheKey, Buffer.from(key));
  return key;
}

export function encryptSecret(plain: string, secret: string, context = 'tms'): string {
  if (!secret || !plain || plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, context), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

export function decryptSecret(value: string, secret: string, context = 'tms'): string {
  if (!value || !value.startsWith(PREFIX)) return value;
  if (!secret) throw new Error('Encrypted value present but APP_SECRET is not configured');
  const [ivB64, tagB64, ctB64] = value.slice(PREFIX.length).split(':');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, context), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}
