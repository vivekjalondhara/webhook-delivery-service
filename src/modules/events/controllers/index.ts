// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';

// ** Constants **
import { EVENT_MESSAGES } from '@/modules/events/constants/event.constant';

// ** Services **
import { publishEvent } from '@/modules/events/services';
import { getEventHistory, listEvents } from '@/modules/events/services/history.service';

// ** Presenters **
import { presentEventDetail, presentEventSummary, presentPublishResult } from '@/modules/events/event.presenter';

// ** Types **
import type { PublishEventInput } from '@/types/event.types';

// 202 Accepted: the event is stored; delivery happens later, in the background.
// A repeated request gets the same 202 and event_id, so a publisher can retry safely.
export const publishEventController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = req.body as PublishEventInput; // checked by publishEventSchema
    const idempotencyKey = req.get('idempotency-key') as string; // required by publishEventHeadersSchema

    const result = await publishEvent({ input, idempotencyKey });

    const responseData = presentPublishResult(result);
    const message = result.duplicate ? EVENT_MESSAGES.SUCCESS.ALREADY_ACCEPTED : EVENT_MESSAGES.SUCCESS.ACCEPTED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 202,
    });
  } catch (error) {
    logError({ message: 'Publish event request failed', error });
    return next(error);
  }
};

export const listEventsController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { limit, before } = req.query; // limit has a default; before is an optional uuid (listEventsSchema)
    const pageSize = Number(limit);
    const cursor = typeof before === 'string' ? before : undefined;

    const events = await listEvents({ userId, limit: pageSize, before: cursor });

    const responseData = events.map(presentEventSummary);
    const message = EVENT_MESSAGES.SUCCESS.LISTED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'List events request failed', error });
    return next(error);
  }
};

export const getEventController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: eventId } = req.params;

    const history = await getEventHistory({ userId, eventId });

    const responseData = presentEventDetail(history);
    const message = EVENT_MESSAGES.SUCCESS.FETCHED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'Get event request failed', error });
    return next(error);
  }
};
