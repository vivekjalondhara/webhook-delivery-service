jest.mock('@/db/repositories/user.repository');
jest.mock('@/common/logger', () => ({
  ...jest.requireActual('@/common/logger'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  logError: jest.fn(),
}));

import { logError, logger } from '@/common/logger';
import { findUserForLogin, setLastLogin } from '@/db/repositories/user.repository';
import { AUTH_MESSAGES } from '@/modules/auth/constants/auth.constant';
import { loginUser } from '@/modules/auth/services/login.service';
import * as password from '@/utils/password';

const findUser = jest.mocked(findUserForLogin);
const lastLogin = jest.mocked(setLastLogin);
const EMAIL = 'shop@example.com';
const PASSWORD = 'shop-password-123';

let passwordHash: string;
beforeAll(async () => {
  passwordHash = await password.hashPassword(PASSWORD);
});

const user = (overrides: Record<string, unknown> = {}) =>
  ({ id: 'u1', email: EMAIL, password_hash: passwordHash, is_active: true, ...overrides }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  lastLogin.mockResolvedValue();
});

describe('loginUser', () => {
  it('logs in with the right password', async () => {
    findUser.mockResolvedValue(user());
    await expect(loginUser({ email: EMAIL, password: PASSWORD })).resolves.toMatchObject({ id: 'u1' });
    expect(lastLogin).toHaveBeenCalledWith('u1');
  });

  it('still checks a password for an unknown email (timing), and answers like a wrong password', async () => {
    findUser.mockResolvedValue(null);
    const verify = jest.spyOn(password, 'verifyPassword');

    await expect(loginUser({ email: 'nobody@example.com', password: PASSWORD })).rejects.toMatchObject({
      status: 401,
      message: AUTH_MESSAGES.ERROR.INVALID_CREDENTIALS,
    });
    expect(verify).toHaveBeenCalledWith({ password: PASSWORD, stored: expect.stringMatching(/^scrypt\$/) }); // the dummy hash
    verify.mockRestore();
  });

  it('does not reveal a disabled account to someone with the wrong password', async () => {
    findUser.mockResolvedValue(user({ is_active: false }));
    await expect(loginUser({ email: EMAIL, password: 'wrong-password-1' })).rejects.toMatchObject({ status: 401 });
    await expect(loginUser({ email: EMAIL, password: PASSWORD })).rejects.toMatchObject({ status: 403 });
  });

  it('still logs in when saving the last login time fails', async () => {
    findUser.mockResolvedValue(user());
    lastLogin.mockRejectedValue(new Error('connection lost'));

    await expect(loginUser({ email: EMAIL, password: PASSWORD })).resolves.toMatchObject({ id: 'u1' });
    expect(logError).toHaveBeenCalledWith({
      message: 'Saving last login time failed',
      error: expect.any(Error),
      context: { userId: 'u1' },
    });
  });

  it('fails with the database error when the user lookup fails (the API answers 503/500)', async () => {
    findUser.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(loginUser({ email: EMAIL, password: PASSWORD })).rejects.toThrow('ECONNREFUSED');
  });

  it('never writes the email or the password to the logs', async () => {
    findUser.mockResolvedValue(null);
    await loginUser({ email: EMAIL, password: PASSWORD }).catch(() => undefined);
    findUser.mockResolvedValue(user());
    await loginUser({ email: EMAIL, password: PASSWORD });

    const logged = JSON.stringify([jest.mocked(logError).mock.calls, jest.mocked(logger.info).mock.calls]);
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain(PASSWORD);
  });
});
