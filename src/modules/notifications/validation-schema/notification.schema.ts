// ** Packages **
import Joi from 'joi';

export const listNotificationsSchema = Joi.object({
  limit: Joi.number().integer().min(1).max(100).default(50),
});
