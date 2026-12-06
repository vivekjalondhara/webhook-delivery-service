// ** Core **
import { Router } from 'express';

// ** Middleware **
import { requireUser } from '@/middleware/auth.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';

// ** Controllers **
import { listNotificationsController } from '@/modules/notifications/controllers';

// ** Validation **
import { listNotificationsSchema } from '@/modules/notifications/validation-schema/notification.schema';

export const notificationsRouter = Router();
notificationsRouter.use(requireUser);

notificationsRouter.get(
  '/',
  validationMiddleware({ schema: listNotificationsSchema, target: 'query' }),
  listNotificationsController,
);
