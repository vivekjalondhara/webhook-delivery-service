# Queue Troubleshooting

## Worker starts but no jobs run

Check:

```bash
WORKER_QUEUES=all npm run dev:worker
docker compose ps
```

Confirm Redis is reachable, the worker role is valid, and PostgreSQL contains pending deliveries.

## Redis is down

The API may log an enqueue error. This is expected to be recoverable: the relay re-enqueues due PostgreSQL deliveries on its next run.

## Delivery is duplicated

Inspect the delivery lease and `delivery_attempts`. The database claim and lease version are authoritative; a duplicate Redis job must not produce a second successful attempt.

## Delivery is stuck

Check `locked_until`. An expired lease is recovered by the relay. Do not manually delete Redis jobs before checking PostgreSQL state.

## Delivery is dead

Use the PostgreSQL `deliveries` row and its `delivery_attempts` history as the durable dead-letter record. Redis failed jobs are disposable and may already be removed after the worker failure. Check `status`, `last_error_class`, `attempt_count`, `finished_at`, and the latest attempt before changing anything.

## Queues appear mixed between environments

Confirm `QUEUE_PREFIX` and `NODE_ENV`. BullMQ keys are namespaced as `<QUEUE_PREFIX>:<NODE_ENV>` to keep development, staging, and production isolated.

## Do not do this

- Do not delete PostgreSQL delivery rows to clear a queue.
- Do not add a second worker implementation with different retry rules.
- Do not log webhook payloads, signing secrets, tokens, or authorization headers.
