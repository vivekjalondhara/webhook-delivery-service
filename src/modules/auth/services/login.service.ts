// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { AUTH_MESSAGES } from '@/modules/auth/constants/auth.constant';

// ** Models **
import type { User } from '@/db/models/user.model';

// ** Repositories **
import { findUserForLogin, setLastLogin } from '@/db/repositories/user.repository';

// ** Utils **
import { hashPassword, verifyPassword } from '@/utils/password';

// ** Types **
import type { LoginInput } from '@/types/auth.types';

// Checked against when the email is unknown, so an unknown email costs the same scrypt work as a wrong
// password and the response time does not reveal which emails exist. Same algorithm and cost as real
// hashes (hashPassword). Made at startup, not on the first unknown email: that first request would
// otherwise be slower (hash + verify) and stand out.
const dummyHash = hashPassword('dummy-password-for-timing');

// The email is already trimmed and lowercased by loginSchema.
export const loginUser = async (input: LoginInput): Promise<User> => {
  const { email, password } = input;
  // No email in the logs (personal data); the user id once we know it.
  const context: { userId?: string } = {};
  try {
    const user = await findUserForLogin(email);
    if (user) context.userId = user.id;

    // A password is always checked, the real hash or the dummy one.
    const fallbackHash = await dummyHash;
    const hashToCheck = user?.password_hash ?? fallbackHash;
    const passwordOk = await verifyPassword({ password, stored: hashToCheck });

    // Same message for an unknown email and a wrong password. Account status only after the password
    // is right, so a guesser cannot learn that a disabled account exists.
    if (!user || !passwordOk) throw new HttpError(401, AUTH_MESSAGES.ERROR.INVALID_CREDENTIALS);
    if (!user.is_active) throw new HttpError(403, AUTH_MESSAGES.ERROR.ACCOUNT_DISABLED);

    // Only a record of when: a failure here must not refuse a correct login.
    try {
      await setLastLogin(user.id);
    } catch (error) {
      logError({ message: 'Saving last login time failed', error, context });
    }

    logger.info('User logged in', context);
    return user; // the controller answers with presentUser(user): the hash never leaves the API
  } catch (error) {
    logError({ message: 'Login failed', error, context });
    throw error;
  }
};
