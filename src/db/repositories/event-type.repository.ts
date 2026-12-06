// ** Models **
import { EventType } from "@/db/models/event-type.model";

// ** Types **
import type {
  EventTypeChanges,
  NewEventType,
} from "@/db/types/event-type.types";
import type { Columns } from "@/db/types/model.types";

// What the API shows about an event type (presentEventType).
const EVENT_TYPE_FIELDS = [
  "name",
  "description",
  "is_active",
  "created_at",
  "updated_at",
] satisfies Columns<EventType>;

export const listEventTypes = (params: {
  activeOnly: boolean;
}): Promise<EventType[]> => {
  const { activeOnly } = params;
  const where = activeOnly ? { is_active: true } : {};
  return EventType.findAll({
    attributes: EVENT_TYPE_FIELDS,
    where,
    order: [["name", "ASC"]],
  });
};

export const findEventType = (name: string): Promise<EventType | null> =>
  EventType.findByPk(name, { attributes: EVENT_TYPE_FIELDS });

export const createEventType = (values: NewEventType): Promise<EventType> =>
  EventType.create(values);

// Only description and is_active can change; the name is permanent.
export const updateEventType = (params: {
  eventType: EventType;
  changes: EventTypeChanges;
}): Promise<EventType> => {
  const { eventType, changes } = params;
  return eventType.update(changes);
};

// Only active types can be subscribed to.
export const findActiveEventTypes = (names: string[]): Promise<EventType[]> =>
  EventType.findAll({
    attributes: ["name"] satisfies Columns<EventType>,
    where: { name: names, is_active: true },
  });
