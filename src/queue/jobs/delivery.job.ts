export interface DeliveryQueueJob {
  deliveryId: string;
}

export const parseDeliveryQueueJob = (data: unknown): DeliveryQueueJob => {
  if (
    typeof data !== 'object' ||
    data === null ||
    typeof (data as { deliveryId?: unknown }).deliveryId !== 'string' ||
    !(data as { deliveryId: string }).deliveryId.trim()
  ) {
    throw new Error('Invalid delivery queue job');
  }

  return { deliveryId: (data as { deliveryId: string }).deliveryId };
};
