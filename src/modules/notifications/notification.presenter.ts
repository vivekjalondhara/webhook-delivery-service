// ** Models **
import type { Notification } from '@/db/models/notification.model';

// ** Types **
import type { NotificationDto } from '@/types/notification.types';

export const presentNotification = (notification: Notification): NotificationDto => {
  return {
    id: notification.id,
    endpoint_id: notification.endpoint_id,
    type: notification.type,
    message: notification.message,
    created_at: notification.created_at.toISOString(),
  };
};
