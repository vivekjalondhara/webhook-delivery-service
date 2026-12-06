// ** Core **
import { Router } from 'express';

// ** Middleware **
import { requireUser } from '@/middleware/auth.middleware';
import { diagnosisRateLimit } from '@/middleware/rate-limit.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';

// ** Controllers **
import {
  createEndpointController,
  deleteEndpointController,
  getEndpointController,
  listEndpointsController,
  rotateSecretController,
  updateEndpointController,
} from '@/modules/endpoints/controllers';
import { diagnoseEndpointController } from '@/modules/diagnosis/controllers';

// ** Validation **
import {
  createEndpointSchema,
  endpointIdSchema,
  rotateSecretSchema,
  updateEndpointSchema,
} from '@/modules/endpoints/validation-schema/endpoint.schema';

// Every route needs a login. The admin gets no extra access here: endpoints belong to their owner.
export const endpointsRouter = Router();
endpointsRouter.use(requireUser);

const validId = validationMiddleware({ schema: endpointIdSchema, target: 'params' });

endpointsRouter.get('/', listEndpointsController);
endpointsRouter.post('/', validationMiddleware({ schema: createEndpointSchema }), createEndpointController);
endpointsRouter.get('/:id', validId, getEndpointController);
endpointsRouter.patch(
  '/:id',
  validId,
  validationMiddleware({ schema: updateEndpointSchema }),
  updateEndpointController,
);
endpointsRouter.delete('/:id', validId, deleteEndpointController);
endpointsRouter.get('/:id/diagnosis', validId, diagnosisRateLimit, diagnoseEndpointController);
endpointsRouter.post(
  '/:id/rotate-secret',
  validId,
  validationMiddleware({ schema: rotateSecretSchema }),
  rotateSecretController,
);
