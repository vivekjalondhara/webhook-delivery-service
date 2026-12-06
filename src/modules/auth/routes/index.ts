// ** Core **
import { Router } from 'express';

// ** Middleware **
import { requireUser } from '@/middleware/auth.middleware';
import { authRateLimit } from '@/middleware/rate-limit.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';

// ** Controllers **
import { loginController, logoutController, meController, registerController } from '@/modules/auth/controllers';

// ** Validation **
import { loginSchema, registerSchema } from '@/modules/auth/validation-schema/auth.schema';

export const authRouter = Router();

authRouter.post('/register', authRateLimit, validationMiddleware({ schema: registerSchema }), registerController);
authRouter.post('/login', authRateLimit, validationMiddleware({ schema: loginSchema }), loginController);
authRouter.post('/logout', logoutController);
authRouter.get('/me', requireUser, meController);
