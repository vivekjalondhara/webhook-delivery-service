// ** Packages **
import Joi from 'joi';

// ** Validation **
import { eventTypeName } from '@/modules/event-types/validation-schema/event-type.schema';

// Format only here; services/assertPublicUrl decides https-only and checks where the host points (SSRF).
// http passes this step only so an allowlisted test receiver can use it.
const url = Joi.string()
  .trim()
  .max(2048)
  .uri({ scheme: ['https', 'http'] });
const eventTypes = Joi.array().items(eventTypeName).min(1).max(50).unique();
const description = Joi.string().trim().max(255).allow(null, '');

// Joi rejects unknown fields, so user_id, id or status on create get 422.
export const createEndpointSchema = Joi.object({
  url: url.required(),
  event_types: eventTypes.required(),
  description,
}).options({ abortEarly: false });

export const updateEndpointSchema = Joi.object({
  url,
  event_types: eventTypes,
  description,
  status: Joi.string().valid('active', 'disabled'),
})
  .min(1)
  .options({ abortEarly: false });

// Up to 7 days. 0 = the old secret stops at once (use when it leaked).
export const rotateSecretSchema = Joi.object({
  grace_seconds: Joi.number()
    .integer()
    .min(0)
    .max(7 * 86_400),
});

export const endpointIdSchema = Joi.object({ id: Joi.string().uuid().required() });
