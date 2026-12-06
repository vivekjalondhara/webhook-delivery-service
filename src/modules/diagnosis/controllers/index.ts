// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';

// ** Constants **
import { DIAGNOSIS_MESSAGES } from '@/modules/diagnosis/constants/diagnosis.constant';

// ** Services **
import { diagnoseEndpoint } from '@/modules/diagnosis/services';

export const diagnoseEndpointController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: endpointId } = req.params;

    const diagnosis = await diagnoseEndpoint({ userId, endpointId });

    const responseData = diagnosis;
    const message = DIAGNOSIS_MESSAGES.SUCCESS.DIAGNOSED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'Diagnose endpoint request failed', error });
    return next(error);
  }
};
