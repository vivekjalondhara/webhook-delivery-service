// ** Models **
import type { Delivery } from '@/db/models/delivery.model';
import type { DeliveryAttempt } from '@/db/models/delivery-attempt.model';
import type { Event } from '@/db/models/event.model';

// ** Types **
import type { DeliveryAttemptDto, DeliveryHistoryDto } from '@/types/delivery.types';
import type {
  EventDetailDto,
  EventHistory,
  EventSummaryDto,
  PublishResult,
  PublishResultDto,
} from '@/types/event.types';

const isoOrNull = (date: Date | null): string | null => (date ? date.toISOString() : null);

export const presentPublishResult = (result: PublishResult): PublishResultDto => {
  return {
    event_id: result.event.id,
    deliveries: result.deliveries,
    duplicate: result.duplicate,
  };
};

export const presentEventSummary = (event: Event): EventSummaryDto => {
  return {
    id: event.id,
    event_type: event.event_type,
    ordering_key: event.ordering_key,
    ordering_seq: event.ordering_seq,
    created_at: event.created_at.toISOString(),
  };
};

const presentAttempt = (attempt: DeliveryAttempt): DeliveryAttemptDto => {
  return {
    attempt_no: attempt.attempt_no,
    started_at: attempt.started_at.toISOString(),
    duration_ms: attempt.duration_ms,
    status_code: attempt.status_code,
    error_class: attempt.error_class,
    response_snippet: attempt.response_snippet,
  };
};

const presentDelivery = (delivery: Delivery): DeliveryHistoryDto => {
  return {
    id: delivery.id,
    endpoint_id: delivery.endpoint_id,
    status: delivery.status,
    attempt_count: delivery.attempt_count,
    next_attempt_at: delivery.next_attempt_at.toISOString(),
    expires_at: delivery.expires_at.toISOString(),
    last_error_class: delivery.last_error_class,
    replayed_from: delivery.replayed_from,
    finished_at: isoOrNull(delivery.finished_at),
    created_at: delivery.created_at.toISOString(),
    attempts: (delivery.attempts ?? []).map(presentAttempt),
  };
};

export const presentEventDetail = ({ event, deliveries }: EventHistory): EventDetailDto => {
  return {
    ...presentEventSummary(event),
    payload: event.payload,
    deliveries: deliveries.map(presentDelivery),
  };
};
