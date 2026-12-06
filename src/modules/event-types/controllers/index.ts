// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';

// ** Constants **
import { EVENT_TYPE_MESSAGES } from '@/modules/event-types/constants/event-type.constant';

// ** Services **
import { createEventType, listEventTypes, updateEventType } from '@/modules/event-types/services';

// ** Presenters **
import { presentEventType } from '@/modules/event-types/event-type.presenter';

// ** Types **
import type { CreateEventTypeInput, UpdateEventTypeInput } from '@/types/event-type.types';

export const listEventTypesController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { isAdmin } = req.tokenData;

    const eventTypes = await listEventTypes(isAdmin);

    const responseData = eventTypes.map(presentEventType);
    const message = EVENT_TYPE_MESSAGES.SUCCESS.LISTED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'List event types request failed', error });
    return next(error);
  }
};

export const createEventTypeController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const input = req.body as CreateEventTypeInput; // checked by createEventTypeSchema

    const eventType = await createEventType({ input, adminId: userId });

    const responseData = presentEventType(eventType);
    const message = EVENT_TYPE_MESSAGES.SUCCESS.CREATED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 201 });
  } catch (error) {
    logError({ message: 'Create event type request failed', error });
    return next(error);
  }
};

export const updateEventTypeController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { name } = req.params;
    const input = req.body as UpdateEventTypeInput; // checked by updateEventTypeSchema

    const eventType = await updateEventType({ name, input, adminId: userId });

    const responseData = presentEventType(eventType);
    const message = EVENT_TYPE_MESSAGES.SUCCESS.UPDATED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 200 });
  } catch (error) {
    logError({ message: 'Update event type request failed', error });
    return next(error);
  }
};
