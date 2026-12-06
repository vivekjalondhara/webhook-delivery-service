// ** Core **
import type { Request, Response } from 'express';

// ** Packages **
import { rateLimit } from 'express-rate-limit';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logger } from '@/common/logger';

// ** Constants **
import { COMMON_MESSAGES } from '@/constants/common.constant';
import { AUTH_MESSAGES } from '@/modules/auth/constants/auth.constant';
import { DIAGNOSIS_MESSAGES } from '@/modules/diagnosis/constants/diagnosis.constant';

const limitReached = (message: string) => {
  return (req: Request, res: Response) => {
    logger.warn('Rate limit reached', {
      ip: req.ip,
      userId: req.tokenData?.userId,
      path: req.originalUrl.split('?')[0],
    });
    return generalResponse({ res, data: null, message, responseType: 'error', toast: false, statusCode: 429 });
  };
};

// shortcut: counts are kept per process; use a shared store (Redis) if the API runs as several instances.
export const apiRateLimit = rateLimit({
  windowMs: env.rateLimitWindowMs,
  limit: env.rateLimitMax,
  // Publishing is our own services at high volume (up to 1,000 events/s), behind a token: not per-IP limited.
  // Health probes come from the load balancer every few seconds: a 429 would take the API out of rotation.
  skip: (req) => (req.method === 'POST' && req.path === '/api/events') || req.path.startsWith('/api/health'),
  standardHeaders: false,
  legacyHeaders: true,
  handler: limitReached(COMMON_MESSAGES.ERROR.TOO_MANY_REQUESTS),
});

// Stricter limit for register and login, to slow down password guessing.
export const authRateLimit = rateLimit({
  windowMs: env.rateLimitWindowMs,
  limit: env.authRateLimitMax,
  standardHeaders: false,
  legacyHeaders: true,
  handler: limitReached(AUTH_MESSAGES.ERROR.TOO_MANY_ATTEMPTS),
});

// Diagnosis may call a paid language model: per user, not per IP, so one tenant cannot run up the
// bill from many addresses. Runs after requireUser. Cached answers count too (simple, and cheap to allow).
export const diagnosisRateLimit = rateLimit({
  windowMs: 60_000,
  limit: () => env.diagnosis.rateLimitMax, // read per request, not at import
  keyGenerator: (req) => `user:${req.tokenData.userId}`,
  standardHeaders: false,
  legacyHeaders: true,
  handler: limitReached(DIAGNOSIS_MESSAGES.ERROR.TOO_MANY_REQUESTS),
});
