// ** Common **
import { logError } from '@/common/logger';

// ** Models **
import type { Notification } from '@/db/models/notification.model';

// ** Repositories **
import { listNotifications as listRecords } from '@/db/repositories/notification.repository';

export const listNotifications = async (params: { userId: string; limit: number }): Promise<Notification[]> => {
  const { userId, limit } = params;
  try {
    return await listRecords({ userId, limit });
  } catch (error) {
    logError({ message: 'List notifications failed', error, context: { userId } });
    throw error;
  }
};
