// ** Types **
import type { PublishEventInput } from '@/types/event.types';

// API
// Request body, as eventLoadTestSchema leaves it (defaults filled in).
export interface EventLoadTestInput {
  user_id: string;
  event_type: string;
  count: number;
  batch_size: number;
  payload: PublishEventInput['payload'];
}

// Queue
// The background job the worker runs (load-test queue).
export interface EventLoadTestJob {
  runId: string;
  userId: string;
  eventType: string;
  count: number;
  batchSize: number;
  payload: PublishEventInput['payload'];
}
