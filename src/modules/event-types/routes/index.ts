// ** Core **
import { Router } from 'express';

// ** Middleware **
import { requireAdmin, requireUser } from '@/middleware/auth.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';

// ** Controllers **
import {
  createEventTypeController,
  listEventTypesController,
  updateEventTypeController,
} from '@/modules/event-types/controllers';

// ** Validation **
import {
  createEventTypeSchema,
  eventTypeNameSchema,
  updateEventTypeSchema,
} from '@/modules/event-types/validation-schema/event-type.schema';

export const eventTypesRouter = Router();
eventTypesRouter.get('/', requireUser, listEventTypesController);

// No delete route: deactivate instead, because old events and subscriptions refer to the name.
export const adminEventTypesRouter = Router();
adminEventTypesRouter.use(requireUser, requireAdmin);
adminEventTypesRouter.post('/', validationMiddleware({ schema: createEventTypeSchema }), createEventTypeController);
adminEventTypesRouter.patch(
  '/:name',
  validationMiddleware({ schema: eventTypeNameSchema, target: 'params' }),
  validationMiddleware({ schema: updateEventTypeSchema }),
  updateEventTypeController,
);
