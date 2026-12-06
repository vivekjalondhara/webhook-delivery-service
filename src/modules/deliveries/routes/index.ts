// ** Core **
import { Router } from 'express';

// ** Middleware **
import { requireUser } from '@/middleware/auth.middleware';
import { validationMiddleware } from '@/middleware/validation.middleware';

// ** Controllers **
import { resendDeliveriesController, resendDeliveryController } from '@/modules/deliveries/controllers';

// ** Validation **
import { bulkResendSchema, deliveryIdSchema } from '@/modules/deliveries/validation-schema/delivery.schema';

// The tenant's own deliveries only: every service lookup filters by user_id.
export const deliveriesRouter = Router();
deliveriesRouter.use(requireUser);

deliveriesRouter.post('/resend', validationMiddleware({ schema: bulkResendSchema }), resendDeliveriesController);
deliveriesRouter.post(
  '/:id/resend',
  validationMiddleware({ schema: deliveryIdSchema, target: 'params' }),
  resendDeliveryController,
);
