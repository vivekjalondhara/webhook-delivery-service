// ** Core **
import type { RequestHandler } from 'express';

// ** Common **
import { logger } from '@/common/logger';

export const requestLoggerMiddleware: RequestHandler = (req, res, next) => {
  const started = Date.now();
  // originalUrl, not path: inside a router req.path loses the mount prefix. No query string: it can hold private values.
  const path = req.originalUrl.split('?')[0];
  res.on('finish', () => {
    const durationMs = Date.now() - started;
    logger.info('HTTP request', {
      requestId: req.requestId,
      method: req.method,
      path,
      status: res.statusCode,
      durationMs,
      userId: req.session?.userId,
    });
  });
  // The client went away before the answer was sent (timeout, closed tab): no 'finish', so log it here.
  res.on('close', () => {
    if (res.writableFinished) return;
    const durationMs = Date.now() - started;
    logger.warn('HTTP request closed before the answer was sent', {
      requestId: req.requestId,
      method: req.method,
      path,
      durationMs,
    });
  });
  next();
};
