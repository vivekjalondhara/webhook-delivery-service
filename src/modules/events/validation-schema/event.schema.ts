// ** Packages **
import Joi from 'joi';

// ** Constants **
import { EVENT_MESSAGES } from '@/modules/events/constants/event.constant';

// ** Validation **
import { eventTypeName } from '@/modules/event-types/validation-schema/event-type.schema';

// Joi rejects unknown fields. payload itself may hold any keys: it is the publisher's data.
export const publishEventSchema = Joi.object({
  user_id: Joi.string().uuid().required(),
  event_type: eventTypeName.required(),
  payload: Joi.alternatives().try(Joi.object(), Joi.array()).required(),
  ordering_key: Joi.string().trim().min(1).max(255),
}).options({ abortEarly: false });

// Printable ASCII without spaces, so a key cannot differ only by invisible characters.
// unknown(true): every other header passes untouched.
export const publishEventHeadersSchema = Joi.object({
  'idempotency-key': Joi.string()
    .min(1)
    .max(255)
    .pattern(/^[\x21-\x7E]+$/)
    .required()
    .messages({ 'string.pattern.base': EVENT_MESSAGES.ERROR.IDEMPOTENCY_KEY_FORMAT }),
}).unknown(true);

export const listEventsSchema = Joi.object({
  limit: Joi.number().integer().min(1).max(100).default(50),
  // The last event id of the previous page (keyset pagination; see listEvents).
  before: Joi.string().uuid(),
});

export const eventIdSchema = Joi.object({ id: Joi.string().uuid().required() });
