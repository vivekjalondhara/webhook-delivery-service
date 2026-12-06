// ** Packages **
import Joi from 'joi';

// ** Constants **
import { EVENT_TYPE_MESSAGES } from '@/modules/event-types/constants/event-type.constant';

// Same rule as the database check: lowercase, digits and _, in dot-separated parts (order.paid).
export const eventTypeName = Joi.string()
  .max(100)
  .pattern(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/)
  .messages({ 'string.pattern.base': EVENT_TYPE_MESSAGES.ERROR.NAME_FORMAT });

export const createEventTypeSchema = Joi.object({
  name: eventTypeName.required(),
  description: Joi.string().trim().max(500).allow(null, ''),
}).options({ abortEarly: false });

// No name here: Joi rejects unknown fields, so a rename attempt gets 422.
export const updateEventTypeSchema = Joi.object({
  description: Joi.string().trim().max(500).allow(null, ''),
  is_active: Joi.boolean(),
})
  .min(1)
  .options({ abortEarly: false });

export const eventTypeNameSchema = Joi.object({ name: eventTypeName.required() });
