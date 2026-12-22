import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * AES-256-GCM encryption for sensitive values at rest (e.g. TMS API keys).
 * Format: enc:v1:<iv b64>:<tag b64>:<ciphertext b64>. Without a secret,
 * values are stored as-is (dev only) and decryption is a no-op.
 */
const PREFIX = 'enc:v1:';

function deriveKey(secret: string): Buffer {
  return scryptSync(secret, 'relayra-at-rest', 32);
}

export function encryptSecret(plain: string, secret: string): string {
  if (!secret || !plain || plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

export function decryptSecret(value: string, secret: string): string {
  if (!value || !value.startsWith(PREFIX)) return value;
  if (!secret) throw new Error('Encrypted value present but APP_SECRET is not configured');
  const [ivB64, tagB64, ctB64] = value.slice(PREFIX.length).split(':');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}
