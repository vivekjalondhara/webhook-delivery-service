// ** Core **
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// ** Config **
import { env } from '@/config/env';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
// Read when used, not at import, so code that never touches secrets does not need the key.
const key = () => Buffer.from(env.secretEncryptionKey, 'hex');

// Standard Webhooks format: "whsec_" + base64 of 32 random bytes. The HMAC key is those decoded bytes,
// so receivers can verify with any Standard Webhooks library.
export const generateSecret = (): string => `whsec_${randomBytes(32).toString('base64')}`;

// Encrypted, not hashed: the worker must read the secret back to sign deliveries.
// Stored as base64(iv | auth tag | ciphertext).
export const encryptSecret = (secret: string): string => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
};

// Throws if the stored value was changed or encrypted with another key.
export const decryptSecret = (stored: string): string => {
  const data = Buffer.from(stored, 'base64');
  const decipher = createDecipheriv(ALGORITHM, key(), data.subarray(0, IV_BYTES));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
};

// Compares two secrets in constant time, so response timing does not leak how much matched.
// Hashing first gives equal-length inputs, which timingSafeEqual requires.
export const safeEqual = (params: { a: string; b: string }): boolean => {
  const { a, b } = params;
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
};
