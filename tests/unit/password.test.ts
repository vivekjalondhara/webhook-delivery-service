import { hashPassword, verifyPassword } from '@/utils/password';

describe('password', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const stored = await hashPassword('correct horse battery');

    expect(stored.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword({ password: 'correct horse battery', stored })).resolves.toBe(true);
    await expect(verifyPassword({ password: 'wrong password here', stored })).resolves.toBe(false);
  });

  it('uses a new salt each time', async () => {
    expect(await hashPassword('same password')).not.toBe(await hashPassword('same password'));
  });

  it('rejects a malformed stored hash', async () => {
    await expect(verifyPassword({ password: 'anything', stored: 'not-a-hash' })).resolves.toBe(false);
  });
});
