import { Router } from 'express';
import { requirePublisher } from '@/middleware/publisher.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';
import { createEventLoadTestController } from '@/modules/load-tests/controllers';
import { eventLoadTestSchema } from '@/modules/load-tests/validation-schema/load-test.schema';

export const loadTestsRouter = Router();

loadTestsRouter.post(
  '/events',
  requirePublisher,
  validationMiddleware({ schema: eventLoadTestSchema }),
  createEventLoadTestController,
);
