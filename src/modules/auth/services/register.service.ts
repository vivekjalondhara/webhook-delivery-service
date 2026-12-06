// ** Packages **
import { UniqueConstraintError } from 'sequelize';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { AUTH_MESSAGES } from '@/modules/auth/constants/auth.constant';

// ** Models **
import type { User } from '@/db/models/user.model';

// ** Repositories **
import { createUser, isEmailTaken } from '@/db/repositories/user.repository';

// ** Utils **
import { hashPassword } from '@/utils/password';

// ** Types **
import type { RegisterInput } from '@/types/auth.types';

export const registerUser = async (input: RegisterInput): Promise<User> => {
  const { name, email, password } = input;
  try {
    const taken = await isEmailTaken(email);
    if (taken) throw new HttpError(409, AUTH_MESSAGES.ERROR.EMAIL_TAKEN);

    const passwordHash = await hashPassword(password);
    const user = await createUser({ name, email, password_hash: passwordHash });
    logger.info('User registered', { userId: user.id });
    return user;
  } catch (error) {
    // Two requests with the same email at the same moment: the unique index stops the second one.
    const failure =
      error instanceof UniqueConstraintError ? new HttpError(409, AUTH_MESSAGES.ERROR.EMAIL_TAKEN) : error;
    logError({ message: 'Register failed', error: failure }); // no email in the logs (personal data)
    throw failure;
  }
};
