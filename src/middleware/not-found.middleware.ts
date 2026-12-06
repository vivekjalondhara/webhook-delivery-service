// ** Core **
import type { RequestHandler } from 'express';

// ** Common **
import { HttpError } from '@/common/http-error';

// ** Constants **
import { COMMON_MESSAGES } from '@/constants/common.constant';

export const notFoundMiddleware: RequestHandler = (_req, _res, next) =>
  next(new HttpError(404, COMMON_MESSAGES.ERROR.ROUTE_NOT_FOUND));
