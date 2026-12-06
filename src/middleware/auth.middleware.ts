// ** Core **
import type { RequestHandler } from 'express';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { COMMON_MESSAGES } from '@/constants/common.constant';

// ** Repositories **
import { findUserById } from '@/db/repositories/user.repository';

export const requireUser: RequestHandler = async (req, _res, next) => {
  try {
    const { userId } = req.session;
    if (!userId) return next(new HttpError(401, COMMON_MESSAGES.ERROR.NOT_LOGGED_IN));

    // Load the user on every request, so a blocked or deleted user loses access at once.
    const user = await findUserById(userId);
    if (!user || !user.is_active) {
      logger.info('Session ended: user deleted or disabled', { userId });
      return req.session.destroy((error: unknown) => {
        // The answer is 401 either way; a session left in Redis expires on its own.
        if (error) logError({ message: 'Ending the session of a removed user failed', error, context: { userId } });
        next(new HttpError(401, COMMON_MESSAGES.ERROR.NOT_LOGGED_IN));
      });
    }

    req.user = user; // findUserById reads only safe fields: never the password hash
    req.tokenData = { userId: user.id, isAdmin: user.is_admin };
    return next();
  } catch (error) {
    logError({ message: 'Loading the logged-in user failed', error, context: { userId: req.session.userId } });
    return next(error);
  }
};

// Use after requireUser.
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.tokenData?.isAdmin) return next();

  logger.warn('Admin route refused', { userId: req.tokenData?.userId, path: req.originalUrl.split('?')[0] });
  return next(new HttpError(403, COMMON_MESSAGES.ERROR.ADMIN_ONLY));
};
