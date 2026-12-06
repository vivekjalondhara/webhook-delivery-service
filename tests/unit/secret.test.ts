import { decryptSecret, encryptSecret, generateSecret } from '@/utils/secret';

describe('endpoint secrets', () => {
  it('generates a long random whsec_ secret', () => {
    const secret = generateSecret();
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(generateSecret()).not.toBe(secret);
  });

  it('encrypts so the stored value never shows the secret, and decrypts it back', () => {
    const secret = generateSecret();
    const stored = encryptSecret(secret);

    expect(stored).not.toContain(secret);
    expect(encryptSecret(secret)).not.toBe(stored); // fresh IV every time
    expect(decryptSecret(stored)).toBe(secret);
  });

  it('refuses a stored value that was changed', () => {
    const stored = Buffer.from(encryptSecret(generateSecret()), 'base64');
    stored[stored.length - 1] ^= 1;
    expect(() => decryptSecret(stored.toString('base64'))).toThrow();
  });
});
