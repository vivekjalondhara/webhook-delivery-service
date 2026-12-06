// ** Common **
import { HttpError } from '@/common/http-error';
import { logError } from '@/common/logger';

// ** Constants **
import { EVENT_MESSAGES } from '@/modules/events/constants/event.constant';

// ** Models **
import type { Event } from '@/db/models/event.model';

// ** Repositories **
import { listEventDeliveries } from '@/db/repositories/delivery.repository';
import { findOwnedEvent, listEvents as listRecords } from '@/db/repositories/event.repository';

// ** Types **
import type { EventHistory } from '@/types/event.types';

// Newest first. `before`: the id of the last event the client already has (the previous page's last
// item); the page continues after it. Another tenant's id is a 404, like everywhere else.
export const listEvents = async (params: { userId: string; limit: number; before?: string }): Promise<Event[]> => {
  const { userId, limit, before } = params;
  try {
    if (!before) return await listRecords({ userId, limit });
    const cursor = await findOwnedEvent({ userId, id: before });
    if (!cursor) throw new HttpError(404, EVENT_MESSAGES.ERROR.NOT_FOUND);
    return await listRecords({ userId, limit, before: { createdAt: cursor.created_at, id: cursor.id } });
  } catch (error) {
    logError({ message: 'List events failed', error, context: { userId } });
    throw error;
  }
};

// 404 for another tenant's event, the same as for one that does not exist.
export const getEventHistory = async (params: { userId: string; eventId: string }): Promise<EventHistory> => {
  const { userId, eventId } = params;
  try {
    const event = await findOwnedEvent({ userId, id: eventId });
    if (!event) throw new HttpError(404, EVENT_MESSAGES.ERROR.NOT_FOUND);
    const deliveries = await listEventDeliveries({ userId, eventId });
    return { event, deliveries };
  } catch (error) {
    logError({ message: 'Get event history failed', error, context: { userId, eventId } });
    throw error;
  }
};
