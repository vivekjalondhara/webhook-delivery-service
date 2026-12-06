// ** Models **
import type { Delivery } from '@/db/models/delivery.model';
import type { Event } from '@/db/models/event.model';

// ** Types **
import type { components } from '@/generated/openapi';

// API
export type PublishEventInput = components['schemas']['PublishEventRequest'];
export type PublishResultDto = components['schemas']['PublishResult'];
export type EventSummaryDto = components['schemas']['EventSummary'];
export type EventDetailDto = components['schemas']['EventDetail'];

// Services
// publishEvent's answer; duplicate = a retry of a request already accepted.
export interface PublishResult {
  event: Event;
  deliveries: number;
  duplicate: boolean;
}

// An event with every delivery (re-sends included) and their attempts.
export interface EventHistory {
  event: Event;
  deliveries: Delivery[];
}
