# Local Queue Testing

## Start dependencies

```bash
npm run docker:infra
npm run db:migrate
```

## Start processes

Terminal 1:

```bash
npm run dev
```

Terminal 2:

```bash
WORKER_QUEUES=all npm run dev:worker
```

## Test a delivery

Create an endpoint and event through the API, then verify the worker log contains:

- `Worker started`
- `Delivery try finished`
- the expected `deliveryId`
- `outcome: succeeded`, `retry`, or `dead`

If the receiver is intentionally unavailable, verify that the delivery becomes `pending`, a retry is scheduled, and eventually becomes `dead` after its TTL rather than disappearing.

## Automated checks

```bash
npm test
npm run typecheck
npm run lint
npm run build
```
