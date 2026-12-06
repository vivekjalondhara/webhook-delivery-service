// ** Core **
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

// ** Common **
import { requestContext } from '@/common/logger';

// Gives each request an id, returned in X-Request-Id. Running the rest of the request inside
// requestContext adds the id to every log line written for it, even deep in services.
export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  requestContext.run({ requestId: req.requestId }, next);
};
