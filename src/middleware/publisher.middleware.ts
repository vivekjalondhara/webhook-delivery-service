// ** Core **
import type { RequestHandler } from 'express';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { EVENT_MESSAGES } from '@/modules/events/constants/event.constant';

// ** Config **
import { env } from '@/config/env';

// ** Utils **
import { safeEqual } from '@/utils/secret';

// Exactly "Bearer <token>": one space-separated token, nothing after it.
const BEARER = /^Bearer\s+(\S+)$/;

// Only our internal services can publish. They send "Authorization: Bearer <PUBLISHER_TOKEN>" and no
// session cookie. A logged-in tenant is a known caller without that right: always 403, whatever token
// it sends, so a tenant cannot probe publisher tokens from the browser.
export const requirePublisher: RequestHandler = (req, _res, next) => {
  try {
    const sessionUserId = req.session?.userId;
    if (sessionUserId) {
      logger.warn('Tenant tried to publish', { userId: sessionUserId });
      return next(new HttpError(403, EVENT_MESSAGES.ERROR.TENANT_CANNOT_PUBLISH));
    }

    const authorization = req.get('authorization') ?? '';
    const match = BEARER.exec(authorization);
    if (!match) return next(new HttpError(401, EVENT_MESSAGES.ERROR.PUBLISHER_TOKEN_REQUIRED));

    const [, token] = match;
    const tokenOk = safeEqual({ a: token, b: env.publisherToken });
    if (!tokenOk) return next(new HttpError(401, EVENT_MESSAGES.ERROR.PUBLISHER_TOKEN_INVALID));
    return next();
  } catch (error) {
    logError({ message: 'Publisher check failed', error });
    return next(error);
  }
};
