// ** Models **
import type { EventType } from '@/db/models/event-type.model';

// ** Types **
import type { EventTypeDto } from '@/types/event-type.types';

export const presentEventType = (eventType: EventType): EventTypeDto => {
  return {
    name: eventType.name,
    description: eventType.description,
    is_active: eventType.is_active,
    created_at: eventType.created_at.toISOString(),
    updated_at: eventType.updated_at.toISOString(),
  };
};
