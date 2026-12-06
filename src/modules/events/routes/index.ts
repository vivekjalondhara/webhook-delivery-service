// ** Core **
import { Router } from 'express';

// ** Middleware **
import { requireUser } from '@/middleware/auth.middleware';
import { requirePublisher } from '@/middleware/publisher.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';

// ** Controllers **
import { getEventController, listEventsController, publishEventController } from '@/modules/events/controllers';

// ** Validation **
import {
  eventIdSchema,
  listEventsSchema,
  publishEventHeadersSchema,
  publishEventSchema,
} from '@/modules/events/validation-schema/event.schema';

export const eventsRouter = Router();

// Publisher check first: an unknown caller learns nothing about the body rules.
eventsRouter.post(
  '/',
  requirePublisher,
  validationMiddleware({ schema: publishEventHeadersSchema, target: 'headers' }),
  validationMiddleware({ schema: publishEventSchema }),
  publishEventController,
);

// Reading is for the tenant (login), publishing for our services (token): two different callers.
eventsRouter.get(
  '/',
  requireUser,
  validationMiddleware({ schema: listEventsSchema, target: 'query' }),
  listEventsController,
);
eventsRouter.get(
  '/:id',
  requireUser,
  validationMiddleware({ schema: eventIdSchema, target: 'params' }),
  getEventController,
);
