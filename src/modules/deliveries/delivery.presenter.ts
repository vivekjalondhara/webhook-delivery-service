// ** Types **
import type { ResendResult, ResendResultDto } from '@/types/delivery.types';

export const presentResendResult = (result: ResendResult): ResendResultDto => {
  return {
    delivery_ids: result.deliveryIds,
    queued: result.deliveryIds.length,
    limit_reached: result.limitReached,
  };
};
