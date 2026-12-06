// ** Packages **
import Joi from 'joi';

export const deliveryIdSchema = Joi.object({ id: Joi.string().uuid().required() });

// to defaults to now (in the service). from must be before to.
export const bulkResendSchema = Joi.object({
  endpoint_id: Joi.string().uuid().required(),
  from: Joi.date().iso().required(),
  to: Joi.date().iso().greater(Joi.ref('from')),
}).options({ abortEarly: false });
