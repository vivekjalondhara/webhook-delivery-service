// ** Packages **
import Joi from 'joi';

// Joi rejects unknown fields by default, so a body with is_admin fails with 422.
export const registerSchema = Joi.object({
  name: Joi.string().trim().min(1).max(100).required(),
  email: Joi.string().trim().lowercase().email().max(255).required(),
  password: Joi.string().min(12).max(128).required(),
}).options({ abortEarly: false });

export const loginSchema = Joi.object({
  email: Joi.string().trim().lowercase().email().max(255).required(),
  password: Joi.string().max(128).required(),
}).options({ abortEarly: false });
