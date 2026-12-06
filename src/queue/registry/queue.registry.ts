// ** Queue names **
export const DELIVERY_QUEUE = 'webhook-deliveries';
export const RETRY_QUEUE = 'webhook-retries';
export const LOAD_TEST_QUEUE = 'webhook-load-tests';

// ** Types **
export type QueueName = typeof DELIVERY_QUEUE | typeof RETRY_QUEUE;
export type LoadTestQueueName = typeof LOAD_TEST_QUEUE;
export type WorkerQueueRole = 'all' | 'fresh' | 'retry';

export type QueueDefinition = Readonly<{
  name: QueueName;
  purpose: 'fresh-deliveries' | 'retry-deliveries';
}>;

// ** Registry **
export const QUEUE_NAMES: readonly QueueName[] = Object.freeze([DELIVERY_QUEUE, RETRY_QUEUE]);

export const QUEUE_DEFINITIONS: Readonly<Record<QueueName, QueueDefinition>> = Object.freeze({
  [DELIVERY_QUEUE]: Object.freeze({ name: DELIVERY_QUEUE, purpose: 'fresh-deliveries' }),
  [RETRY_QUEUE]: Object.freeze({ name: RETRY_QUEUE, purpose: 'retry-deliveries' }),
});

const QUEUES_BY_ROLE: Readonly<Record<WorkerQueueRole, readonly QueueName[]>> = Object.freeze({
  all: Object.freeze([DELIVERY_QUEUE, RETRY_QUEUE] as QueueName[]),
  fresh: Object.freeze([DELIVERY_QUEUE] as QueueName[]),
  retry: Object.freeze([RETRY_QUEUE] as QueueName[]),
});

export const queuesForWorkerRole = (role: WorkerQueueRole): QueueName[] => {
  const queues = QUEUES_BY_ROLE[role];
  if (!queues) throw new Error(`Unsupported worker queue role: ${role}`);
  return [...queues];
};
