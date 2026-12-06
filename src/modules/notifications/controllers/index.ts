// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';

// ** Constants **
import { NOTIFICATION_MESSAGES } from '@/modules/notifications/constants/notification.constant';

// ** Services **
import { listNotifications } from '@/modules/notifications/services';

// ** Presenters **
import { presentNotification } from '@/modules/notifications/notification.presenter';

export const listNotificationsController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { limit } = req.query; // a number with a default, set by listNotificationsSchema
    const pageSize = Number(limit);

    const notifications = await listNotifications({ userId, limit: pageSize });

    const responseData = notifications.map(presentNotification);
    const message = NOTIFICATION_MESSAGES.SUCCESS.LISTED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'List notifications request failed', error });
    return next(error);
  }
};
