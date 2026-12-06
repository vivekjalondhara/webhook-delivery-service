// ** Core **
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// ** Common **
import { errorDetails, logger } from '@/common/logger';

// scrypt is built into Node, so no extra dependency (see DECISIONS.md).
const N = 16384;
const r = 8;
const p = 1;
const KEY_LENGTH = 64;

const derive = (params: { password: string; salt: Buffer; options: ScryptOptions }): Promise<Buffer> => {
  const { password, salt, options } = params;
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
};

// Stored as: scrypt$N$r$p$salt$hash (base64), so parameters can change later without breaking old hashes.
export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const hash = await derive({ password, salt, options: { N, r, p } });
  const saltBase64 = salt.toString('base64');
  const hashBase64 = hash.toString('base64');
  return ['scrypt', N, r, p, saltBase64, hashBase64].join('$');
};

export const verifyPassword = async (params: { password: string; stored: string }): Promise<boolean> => {
  const { password, stored } = params;
  try {
    const [algorithm, n, rr, pp, salt, hash] = stored.split('$');
    if (algorithm !== 'scrypt' || !salt || !hash) return false;

    const expected = Buffer.from(hash, 'base64');
    const saltBytes = Buffer.from(salt, 'base64');
    const options = { N: Number(n), r: Number(rr), p: Number(pp) };
    const actual = await derive({ password, salt: saltBytes, options });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch (error) {
    // A corrupted stored hash must not crash login: treat it as a wrong password.
    logger.error('Password check failed: bad stored hash', errorDetails(error));
    return false;
  }
};
