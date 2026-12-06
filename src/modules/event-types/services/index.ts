// ** Packages **
import { UniqueConstraintError } from 'sequelize';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { EVENT_TYPE_MESSAGES } from '@/modules/event-types/constants/event-type.constant';

// ** Models **
import type { EventType } from '@/db/models/event-type.model';

// ** Repositories **
import {
  createEventType as createRecord,
  findEventType,
  listEventTypes as listRecords,
  updateEventType as updateRecord,
} from '@/db/repositories/event-type.repository';

// ** Types **
import type { EventTypeChanges } from '@/db/types/event-type.types';
import type { CreateEventTypeInput, UpdateEventTypeInput } from '@/types/event-type.types';

// Users only see types they can subscribe to; the admin also sees deactivated ones.
export const listEventTypes = async (isAdmin: boolean): Promise<EventType[]> => {
  try {
    return await listRecords({ activeOnly: !isAdmin });
  } catch (error) {
    logError({ message: 'Listing event types failed', error, context: { isAdmin } });
    throw error;
  }
};

export const createEventType = async (params: { input: CreateEventTypeInput; adminId: string }): Promise<EventType> => {
  const { input, adminId } = params;
  const { name, description } = input;
  try {
    const newEventType = {
      name,
      description: description || null,
      created_by: adminId,
      updated_by: adminId,
    };
    const eventType = await createRecord(newEventType);
    logger.info('Event type created', { name: eventType.name, adminId });
    return eventType;
  } catch (error) {
    const failure =
      error instanceof UniqueConstraintError ? new HttpError(409, EVENT_TYPE_MESSAGES.ERROR.ALREADY_EXISTS) : error;
    logError({ message: 'Creating event type failed', error: failure, context: { name, adminId } });
    throw failure;
  }
};

export const updateEventType = async (params: {
  name: string;
  input: UpdateEventTypeInput;
  adminId: string;
}): Promise<EventType> => {
  const { name, input, adminId } = params;
  try {
    const eventType = await findEventType(name);
    if (!eventType) throw new HttpError(404, EVENT_TYPE_MESSAGES.ERROR.NOT_FOUND);

    // A field left out of the request is undefined: it stays as it is.
    const { description, is_active: isActive } = input;
    const changes: EventTypeChanges = { updated_by: adminId };
    if (description !== undefined) changes.description = description || null;
    if (isActive !== undefined) changes.is_active = isActive;

    const updated = await updateRecord({ eventType, changes });
    logger.info('Event type updated', { name, changes, adminId });
    return updated;
  } catch (error) {
    logError({ message: 'Updating event type failed', error, context: { name, adminId } });
    throw error;
  }
};
