// ** Core **
import type { Request, RequestHandler } from 'express';

// ** Packages **
import type Joi from 'joi';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError } from '@/common/logger';

// ** Constants **
import { VALIDATION_MESSAGES } from '@/constants/common.constant';

type ValidationTarget = 'body' | 'query' | 'params' | 'headers';

export const validationMiddleware = (params: {
  schema: Joi.Schema<unknown>;
  target?: ValidationTarget;
}): RequestHandler => {
  const { schema, target = 'body' } = params;
  return (req, _res, next) => {
    try {
      // Friendly messages for every schema; field names shown without quotes ("email", not "\"email\"").
      const result = schema.validate(req[target], {
        abortEarly: false,
        messages: VALIDATION_MESSAGES,
        errors: { wrap: { label: false } },
      });
      if (result.error) return next(new HttpError(422, result.error.details.map((detail) => detail.message).join(' ')));
      const { value } = result;

      // Use the cleaned value (trimmed, lowercased...) from here on. Headers are only checked:
      // Node owns req.headers, so they are never replaced.
      if (target === 'body') req.body = value;
      else if (target === 'query') req.query = value as Request['query'];
      else if (target === 'params') req.params = value as Request['params'];
      return next();
    } catch (error) {
      logError({ message: 'Validation failed unexpectedly', error, context: { target } });
      return next(error);
    }
  };
};
