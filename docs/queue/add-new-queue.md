# Adding a Queue

Do not add a queue by changing only an environment variable. The queue must be registered and tested end to end.

## Checklist

1. Add the queue name and type to `src/queue/registry/queue.registry.ts`.
2. Add its purpose to `QUEUE_DEFINITIONS`.
3. Add it to the appropriate worker role in `QUEUES_BY_ROLE`.
4. Update `queueFor()` in `src/queue/producer/queue.producer.ts` if routing depends on job state.
5. Add or update the job data type in `src/types`.
6. Add the producer call from the feature service.
7. Add the consumer handler in the worker flow.
8. Define the idempotency key and confirm duplicate delivery is safe.
9. Decide retry behavior and confirm final failures are persisted as `dead` in PostgreSQL.
10. Add unit tests for routing and duplicate job IDs.
11. Add an integration test with Redis and PostgreSQL if the persistence flow changes.
12. Run all verification commands before deployment.

For delivery queues, add the runtime parser in `src/queue/jobs` and apply it at the worker boundary. For a different job shape, add a queue-specific parser and processor while preserving the generic worker manager used by internal load-test jobs.

## Required behavior

- A job must be safe to run more than once.
- A job must be acknowledged only after the PostgreSQL outcome is saved.
- Redis failure must be recoverable by the relay.
- Waiting and delayed jobs must both count toward queue backpressure.
- Queue names must use the configured environment prefix.
- Worker shutdown must not lose a claimed delivery; the lease must recover it.
- Logs must contain queue name, delivery ID, worker ID and error class, never secrets or payloads.
