// ** Packages **
import type { Transaction } from 'sequelize';

// ** Models **
import { DeliveryAttempt } from '@/db/models/delivery-attempt.model';

// ** Types **
import type { NewDeliveryAttempt } from '@/db/types/delivery.types';
import type { Columns } from '@/db/types/model.types';

// Append-only: there is no update or delete here on purpose.

export const createAttempt = (params: {
  values: NewDeliveryAttempt;
  transaction: Transaction;
}): Promise<DeliveryAttempt> => {
  const { values, transaction } = params;
  return DeliveryAttempt.create(values, { transaction });
};

// AI diagnosis input: an endpoint's most recent tries. Uses delivery_attempts_endpoint_started.
// The caller must check the endpoint belongs to the user first.
export const listRecentEndpointAttempts = (params: {
  endpointId: string;
  limit: number;
}): Promise<DeliveryAttempt[]> => {
  const { endpointId, limit } = params;
  const attributes = [
    'id',
    'started_at',
    'duration_ms',
    'status_code',
    'error_class',
    'response_snippet',
  ] satisfies Columns<DeliveryAttempt>;
  return DeliveryAttempt.findAll({
    attributes,
    where: { endpoint_id: endpointId },
    order: [['started_at', 'DESC']],
    limit,
  });
};
