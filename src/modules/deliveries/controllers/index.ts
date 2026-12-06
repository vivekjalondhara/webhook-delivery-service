// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';

// ** Constants **
import { DELIVERY_MESSAGES } from '@/modules/deliveries/constants/delivery.constant';

// ** Services **
import { resendDeliveries, resendDelivery } from '@/modules/deliveries/services/resend.service';

// ** Presenters **
import { presentResendResult } from '@/modules/deliveries/delivery.presenter';

// ** Types **
import type { BulkResendInput } from '@/types/delivery.types';

// 202: queued, not yet delivered. The event's history shows how it goes.
export const resendDeliveryController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: deliveryId } = req.params;

    const result = await resendDelivery({ userId, deliveryId });

    const responseData = presentResendResult(result);
    const message = DELIVERY_MESSAGES.SUCCESS.RESENT;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 202 });
  } catch (error) {
    logError({ message: 'Re-send delivery request failed', error });
    return next(error);
  }
};

export const resendDeliveriesController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const input = req.body as BulkResendInput; // checked by bulkResendSchema

    const result = await resendDeliveries({ userId, input });

    const responseData = presentResendResult(result);
    const message = DELIVERY_MESSAGES.SUCCESS.BULK_RESENT(responseData.queued);
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 202 });
  } catch (error) {
    logError({ message: 'Bulk re-send request failed', error });
    return next(error);
  }
};
