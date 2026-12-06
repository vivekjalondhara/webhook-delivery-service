# Queue Management

The webhook system uses BullMQ with Redis for dispatching webhook delivery work. PostgreSQL remains the source of truth for delivery state, attempts, leases and final outcomes.

## Structure

```text
src/queue/
  index.ts
  jobs/delivery.job.ts
  registry/queue.registry.ts
  connection/redis.connection.ts
  producer/queue.producer.ts
  consumer/worker.manager.ts

src/worker/index.ts
docs/queue/
```

Feature modules must use the public queue API from `src/queue`. Feature modules must not create BullMQ queues or workers directly.

Webhook HTTP transport lives in `src/utils/webhook-sender.ts` and delivery orchestration in `src/modules/deliveries/services/deliver.service.ts`; endpoint CRUD remains under `src/modules/endpoints`; delivery state and attempts remain in PostgreSQL.

## Current queues

| Queue                | Purpose              | Worker role    |
| -------------------- | -------------------- | -------------- |
| `webhook-deliveries` | First delivery tries | `fresh`, `all` |
| `webhook-retries`    | Retry tries          | `retry`, `all` |

Retries are separated so a retry storm cannot consume all slots needed by new deliveries.

Queue keys are namespaced with `QUEUE_PREFIX:NODE_ENV`. Relay backpressure counts both waiting and delayed jobs. A delivery that reaches its final failure is a PostgreSQL `dead` row with its `delivery_attempts`; that is the durable dead-letter record. Redis jobs are disposable dispatch records.

## Worker commands

```bash
npm run dev:worker
WORKER_QUEUES=all npm run dev:worker
WORKER_QUEUES=fresh npm run dev:worker
WORKER_QUEUES=retry npm run dev:worker
```

Run the API separately with `npm run dev`. Redis and PostgreSQL must be available first.

## Verification

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

See [add-new-queue.md](./add-new-queue.md), [local-testing.md](./local-testing.md), and [troubleshooting.md](./troubleshooting.md).
