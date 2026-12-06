import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '@/config/env';
import { HttpError } from '@/common/http-error';
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';
import { enqueueEventLoadTest } from '@/queue';
import type { EventLoadTestInput, EventLoadTestJob } from '@/types/load-test.types';

export const createEventLoadTestController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (env.nodeEnv === 'production') throw new HttpError(404, 'Route not found.');
    const {
      user_id: userId,
      event_type: eventType,
      count,
      batch_size: batchSize,
      payload,
    } = req.body as EventLoadTestInput;
    const job: EventLoadTestJob = {
      runId: randomUUID(),
      userId,
      eventType,
      count,
      batchSize,
      payload,
    };
    const queued = await enqueueEventLoadTest(job);
    return generalResponse({
      res,
      data: { job_id: queued.id, count, batch_size: batchSize },
      statusCode: 202,
    });
  } catch (error) {
    logError({ message: 'Event load test request failed', error });
    return next(error);
  }
};
