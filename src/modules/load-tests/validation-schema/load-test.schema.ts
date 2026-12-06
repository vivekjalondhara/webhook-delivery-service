import Joi from 'joi';
import { eventTypeName } from '@/modules/event-types/validation-schema/event-type.schema';

export const eventLoadTestSchema = Joi.object({
  user_id: Joi.string().uuid().required(),
  event_type: eventTypeName.required(),
  count: Joi.number().integer().min(1).max(200_000).default(1),
  batch_size: Joi.number().integer().min(1).max(500).default(100),
  payload: Joi.alternatives().try(Joi.object(), Joi.array()).default({}),
}).options({ abortEarly: false });
