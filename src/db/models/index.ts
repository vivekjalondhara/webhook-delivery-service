// ** Models **
import { Delivery } from './delivery.model';
import { DeliveryAttempt } from './delivery-attempt.model';
import { Endpoint } from './endpoint.model';
import { EndpointEventType } from './endpoint-event-type.model';
import { EndpointSecret } from './endpoint-secret.model';
import { Event } from './event.model';
import { EventType } from './event-type.model';
import { Notification } from './notification.model';
import { OrderingKey } from './ordering-key.model';
import { User } from './user.model';

export const models = [
  User,
  EventType,
  Endpoint,
  EndpointEventType,
  EndpointSecret,
  OrderingKey,
  Event,
  Delivery,
  DeliveryAttempt,
  Notification,
];
