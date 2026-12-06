# Webhook Delivery Service

A multi-tenant webhook delivery platform for reliably and securely distributing internal application events to customer-registered HTTP endpoints.

Tenants can manage subscriptions, inspect delivery history, resend failed deliveries, rotate signing secrets, and obtain AI-assisted failure diagnoses. The service supports at-least-once delivery, retries within a 24-hour window, and ordering where requested.

Design: [DESIGN.md](DESIGN.md) · Decisions: [DECISIONS.md](DECISIONS.md) · AI use: [AI_USAGE.md](AI_USAGE.md) ·
Queue docs: [docs/queue/](docs/queue/README.md)

## Table of contents

1. [Key features](#key-features)
2. [System architecture](#system-architecture)
3. [Tech stack](#tech-stack)
4. [Prerequisites](#prerequisites)
5. [Setup with Docker (recommended)](#setup-with-docker-recommended)
6. [Setup without Docker (local development)](#setup-without-docker-local-development)
7. [Environment variables](#environment-variables)
8. [npm scripts](#npm-scripts)
9. [Troubleshooting](#troubleshooting)
10. [Who can call what](#who-can-call-what)
11. [Walkthrough](#walkthrough)
12. [Using the test receiver to show each failure](#using-the-test-receiver-to-show-each-failure)
13. [Queue dashboard (BullMQ)](#queue-dashboard-bullmq)
14. [Verifying a delivery (for receivers)](#verifying-a-delivery-for-receivers)
15. [Internal event load test](#internal-event-load-test)
16. [Tests](#tests)
17. [AI failure diagnosis](#ai-failure-diagnosis)
18. [Assumptions](#assumptions)
19. [Project layout](#project-layout)

## Key features

- Multi-tenant endpoint management and tenant-isolated delivery history.
- Idempotent event publishing and at-least-once webhook delivery.
- Separate fresh-delivery and retry queues with independent worker pools.
- Retry backoff with jitter, circuit breaking, endpoint disabling, and concurrency limits.
- Ordering keys, crash recovery, and worker fencing.
- Standard Webhooks signatures and signing-secret rotation with a grace period.
- SSRF protection, session authentication, and publisher-token authorization.
- AI-assisted failure diagnosis with redaction, caching, output validation, and rule-based fallback.
- Development test receiver, BullMQ dashboard, and background load testing.

## System architecture

```mermaid
flowchart TD
    P[Internal publisher] --> A[Express API]
    T[Tenant] --> A
    A --> D[(PostgreSQL)]
    A --> R[(Redis / BullMQ)]
    D --> L[Recovery relay]
    L --> R
    R --> F[Fresh delivery workers]
    R --> W[Retry workers]
    F --> E[Customer webhook endpoints]
    W --> E
    F --> D
    W --> D
    A --> G[AI diagnosis / rule-based fallback]
```

PostgreSQL stores durable delivery history and state. Redis supports job dispatch, sessions, and diagnosis caching. Separate worker pools prevent retry traffic from consuming all first-attempt capacity. Receivers must deduplicate requests using the stable `webhook-id` because delivery is at-least-once.

## Tech stack

| Part          | Used                                                            |
| ------------- | --------------------------------------------------------------- |
| Runtime       | Node.js 22 (works on ≥ 20.9), TypeScript                        |
| API           | Express, Joi validation, Swagger UI from `openapi/openapi.yaml` |
| Database      | PostgreSQL 16 through Sequelize (migrations + seeders)          |
| Queue / cache | Redis 8: BullMQ jobs, login sessions, diagnosis cache           |
| Tests         | Jest, Supertest                                                 |

The system runs as separate processes: the **API** (`src/server.ts`), one or more **workers**
(`src/worker/index.ts`), a **test receiver** (`src/receiver/index.ts`, development only) and an optional
**queue dashboard** (`src/queue-dashboard/index.ts`, development only).

## Prerequisites

| Setup          | You need                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------- |
| With Docker    | Docker with Compose v2 (`docker compose version`), `openssl` to generate secrets                   |
| Without Docker | Node.js 22 + npm, PostgreSQL 16, Redis 7+ (or use `npm run docker:infra` for these two), `openssl` |

Free ports on `127.0.0.1`: `3000` (API), `3001` (queue dashboard), `4000` (test receiver), `5432`
(Postgres), `6384` (Redis, mapped from the container's 6379).

## Setup with Docker (recommended)

**1. Create `.env` with real secrets.** Compose refuses to start without `SESSION_SECRET`,
`SECRET_ENCRYPTION_KEY`, `PUBLISHER_TOKEN` and `ADMIN_PASSWORD`; there are no fallback credentials.

```bash
cp .env.example .env
sed -i "s/^SESSION_SECRET=.*/SESSION_SECRET=$(openssl rand -hex 32)/; s/^SECRET_ENCRYPTION_KEY=.*/SECRET_ENCRYPTION_KEY=$(openssl rand -hex 32)/; s/^PUBLISHER_TOKEN=.*/PUBLISHER_TOKEN=$(openssl rand -hex 32)/; s/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=$(openssl rand -base64 18)/" .env
chmod 600 .env
```

(On macOS use `sed -i ''` instead of `sed -i`.) Open `.env` and note `ADMIN_EMAIL` / `ADMIN_PASSWORD`:
that is the admin login the seeder creates.

**2. Build and start everything.**

```bash
docker compose up -d --build        # same as: npm run docker:full
```

This starts, in order:

| Service           | What it does                                                                                                     | URL                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `postgres`        | Database (volume `pg-data`)                                                                                      | `localhost:5432`        |
| `redis`           | Queue, sessions, cache (append-only file, volume `redis-data`)                                                   | `localhost:6384`        |
| `migrate`         | One-off: runs migrations and seeders (admin user + 7 event types), then exits                                    | –                       |
| `api`             | REST API + Swagger UI                                                                                            | <http://localhost:3000> |
| `worker` ×2       | Send first tries (`WORKER_QUEUES=fresh`); share the queue, coordinate claims to avoid concurrent duplicate sends | –                       |
| `retry-worker`    | Sends retries in its own pool, so retries never take the slots of new events                                     | –                       |
| `receiver`        | Test webhook receiver you can steer                                                                              | <http://localhost:4000> |
| `queue-dashboard` | Optional, not started by default: `docker compose up -d queue-dashboard`                                         | <http://localhost:3001> |

**3. Check it is up.**

```bash
docker compose ps                                  # api shows "healthy" once ready
curl -s localhost:3000/api/health/live             # process is up
curl -s localhost:3000/api/health/ready            # Postgres and Redis answer (503 otherwise)
```

API docs (Swagger UI): <http://localhost:3000/api/docs/>. Then follow the [Walkthrough](#walkthrough).

**4. Watch a whole delivery life quickly (optional).** Short retries and breaker cooldown:

```bash
RETRY_SCHEDULE=2s,4s,8s BREAKER_COOLDOWN_SECONDS=10 docker compose up -d --build
```

**5. Stop.** `docker compose down` keeps the data; `docker compose down -v` also deletes the Postgres and
Redis volumes (fresh start).

## Setup without Docker (local development)

Runs the Node processes on your machine with hot reload (`tsx watch`).

**1. Install dependencies.**

```bash
npm ci
```

**2. Start Postgres and Redis.** Either your own installs, or only these two in Docker:

```bash
npm run docker:infra                # postgres on 5432, redis on 6384
```

**3. Create `.env`.** Same secret commands as [Docker step 1](#setup-with-docker-recommended). The
defaults in `.env.example` already point at the local ports:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/webhooks
REDIS_URL=redis://127.0.0.1:6384/0
```

Change them if your own Postgres/Redis listen elsewhere (a stock Redis is on `6379`). To let the local
test receiver through the SSRF guard, also set `SSRF_ALLOWLIST_HOSTS=localhost` (development only).

**4. Create the tables and seed data.**

```bash
npm run db:setup                    # db:migrate + db:seed (admin user + event types); safe to re-run
```

The `webhooks` database must exist. `npm run docker:infra` creates it; on your own Postgres run
`createdb webhooks` (or `npx sequelize-cli db:create`).

**5. Start the processes, each in its own terminal.**

```bash
npm run dev                         # API on http://localhost:3000
npm run dev:worker                  # worker (serves both queues: WORKER_QUEUES=all)
npm run dev:receiver                # test receiver on http://localhost:4000 (optional)
npm run dev:queue-dashboard         # queue dashboard on http://localhost:3001 (optional)
```

Run `npm run dev:worker` in a second terminal too to see two workers share the work. In the
walkthrough, register endpoints as `http://localhost:4000/hooks/<name>` instead of `http://receiver:4000/...`.

**6. Production-style build.**

```bash
npm run build                       # compiles to dist/
npm start                           # API
npm run worker                      # worker
```

With `NODE_ENV=production` you must set `TRUST_PROXY` (number of proxies in front of the API) and leave
`SSRF_ALLOWLIST_HOSTS` empty, or the process refuses to start. The receiver and queue dashboard refuse
to run in production.

## Environment variables

All are read and validated once at startup in [src/config/env.ts](src/config/env.ts); a missing or wrong
value stops the process with `Invalid environment: ...`. Every other setting (delivery TTL 24 h, HTTP
timeout 10 s, lease 60 s, worker concurrency 20, in-flight limits 10/100, rate limits, ...) is a fixed
value in that file.

| Variable                                        | Required   | Default                           | Meaning                                                                                                                                    |
| ----------------------------------------------- | ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                  | yes        | –                                 | Postgres URL (`postgres://` or `postgresql://`)                                                                                            |
| `REDIS_URL`                                     | no         | `redis://127.0.0.1:6384/0`        | Redis URL (`redis://` or `rediss://`)                                                                                                      |
| `SESSION_SECRET`                                | yes        | –                                 | At least 32 characters; signs the login session cookie                                                                                     |
| `SECRET_ENCRYPTION_KEY`                         | yes        | –                                 | 64 hex characters (32 bytes); encrypts endpoint signing secrets at rest. Changing it makes stored secrets unreadable                       |
| `PUBLISHER_TOKEN`                               | yes        | –                                 | At least 32 characters; internal services send `Authorization: Bearer <token>` to publish events                                           |
| `NODE_ENV`                                      | no         | `development`                     | `development`, `test` or `production`. Also names the Redis queue keys: `webhook-system:<NODE_ENV>:*`                                      |
| `PORT`                                          | no         | `3000`                            | API port                                                                                                                                   |
| `TRUST_PROXY`                                   | prod       | `0`                               | Number of proxies in front of the API; must be > 0 in production                                                                           |
| `RETRY_SCHEDULE`                                | no         | `10s,30s,2m,10m,30m,1h,2h,4h`     | Wait before each retry (±10% jitter); the last value repeats until the 24 h deadline                                                       |
| `BREAKER_COOLDOWN_SECONDS`                      | no         | `60`                              | How long 5 failures in a row pause an endpoint                                                                                             |
| `WORKER_QUEUES`                                 | no         | `all`                             | Queues a worker serves: `fresh` (first tries), `retry`, or `all`. Compose sets `fresh` and `retry`                                         |
| `SSRF_ALLOWLIST_HOSTS`                          | no         | empty                             | Comma-separated hosts exempt from SSRF rules (test receiver only: `receiver` in Compose, `localhost` locally). Must be empty in production |
| `DIAGNOSIS_PROVIDER`                            | no         | `fake`                            | `fake` (no network, no key), `openrouter` (needs `DIAGNOSIS_API_KEY`) or `openai` (Ollama at `http://localhost:11434/v1`)                  |
| `DIAGNOSIS_API_KEY`                             | openrouter | empty                             | API key for OpenRouter                                                                                                                     |
| `DIAGNOSIS_MODEL`                               | no         | per provider                      | `particle-ai/particle-1:free` (openrouter) or `llama3.2:3b` (openai)                                                                       |
| `DIAGNOSIS_TIMEOUT_MS`                          | no         | `8000`                            | How long to wait for the model before the rule-based answer                                                                                |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | seeding    | `Admin` / `admin@example.com` / – | Admin account created by `npm run db:seed` (and the Compose `migrate` step, which requires `ADMIN_PASSWORD`)                               |
| `TEST_DATABASE_URL`                             | `test:db`  | –                                 | Database for `npm run test:db`; **wiped** by the tests                                                                                     |
| `RECEIVER_PORT`                                 | no         | `4000`                            | Test receiver port                                                                                                                         |
| `QUEUE_DASHBOARD_HOST` / `QUEUE_DASHBOARD_PORT` | no         | `127.0.0.1` / `3001`              | Queue dashboard bind address                                                                                                               |

## npm scripts

| Script                                                          | What it does                                                      |
| --------------------------------------------------------------- | ----------------------------------------------------------------- |
| `npm run dev`                                                   | API with hot reload                                               |
| `npm run dev:worker` / `dev:receiver` / `dev:queue-dashboard`   | The other processes with hot reload                               |
| `npm run build`                                                 | Compile TypeScript to `dist/`                                     |
| `npm start` / `npm run worker` / `receiver` / `queue-dashboard` | Run the compiled processes                                        |
| `npm run db:migrate` / `db:migrate:undo`                        | Apply / undo the last migration                                   |
| `npm run db:seed` / `db:setup`                                  | Seed admin + event types / migrate and seed                       |
| `npm run docker:full`                                           | Build and run the complete stack                                  |
| `npm run docker:infra`                                          | Run only PostgreSQL and Redis                                     |
| `npm run docker:migrate`                                        | Run migrations and seeders in Docker                              |
| `npm run docker:ps` / `docker:logs` / `docker:down`             | Status / follow logs / stop and remove containers                 |
| `npm test` / `test:coverage` / `test:watch`                     | Unit + HTTP tests (no database needed)                            |
| `npm run test:db`                                               | Tests on a real Postgres (needs `TEST_DATABASE_URL`)              |
| `npm run typecheck` / `lint` / `format` / `format:check`        | TypeScript, ESLint, Prettier                                      |
| `npm run eval`                                                  | AI diagnosis accuracy and safety run                              |
| `npm run openapi:types`                                         | Regenerate `src/generated/openapi.ts` from `openapi/openapi.yaml` |

## Troubleshooting

| Symptom                                                                  | Fix                                                                                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `SESSION_SECRET must be set` (or another `... must be set`) from Compose | `.env` is missing or a secret is empty: redo [Docker step 1](#setup-with-docker-recommended)              |
| `Invalid environment: ...` at startup                                    | The message names the variable; see [Environment variables](#environment-variables) for its format        |
| `ECONNREFUSED 127.0.0.1:6384` / `:5432`                                  | Postgres or Redis is not running: `npm run docker:infra`, or fix `REDIS_URL` / `DATABASE_URL`             |
| `database "webhooks" does not exist`                                     | `npx sequelize-cli db:create`, then `npm run db:setup`                                                    |
| `port is already allocated` / `EADDRINUSE`                               | Another process uses 3000/3001/4000/5432/6384: stop it, or change the port mapping in `compose.yaml`      |
| Endpoint registration answers 422 for the test receiver                  | Its host is not in `SSRF_ALLOWLIST_HOSTS` (`receiver` in Docker, `localhost` locally)                     |
| Events published but nothing is delivered                                | No worker running, or its `WORKER_QUEUES` misses a queue: check `docker compose logs worker retry-worker` |
| Login works but the cookie is never sent back (production)               | Set `TRUST_PROXY` to the number of proxies in front of the API                                            |
| Want a completely fresh database                                         | `docker compose down -v && docker compose up -d --build`                                                  |

More queue-specific cases: [docs/queue/troubleshooting.md](docs/queue/troubleshooting.md).

## Who can call what

| Caller                | Identified by                                                    | Can                                                                                              |
| --------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Tenant (a customer)   | Session cookie from `POST /api/auth/login`; session in Redis     | Own endpoints, events, deliveries, notifications, diagnosis. Another tenant's ids answer **404** |
| Our internal services | `Authorization: Bearer $PUBLISHER_TOKEN` (constant-time compare) | `POST /api/events` only. A logged-in tenant gets 403 there                                       |
| Admin                 | Tenant with `is_admin`                                           | Manage event types                                                                               |

## Walkthrough

Uses the Docker setup (locally, replace `receiver:4000` with `localhost:4000`). Load the publisher token
from `.env` into your shell first: `set -a; . ./.env; set +a`.

```bash
# 1. A tenant
curl -s localhost:3000/api/auth/register -H 'content-type: application/json' \
  -d '{"name":"Shop","email":"shop@example.com","password":"shop-password-123"}'
curl -s -c jar localhost:3000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"shop@example.com","password":"shop-password-123"}'      # note data.id = user_id

# 2. An endpoint on the test receiver. The response holds the signing secret, shown only once.
curl -s -b jar localhost:3000/api/endpoints -H 'content-type: application/json' \
  -d '{"url":"http://receiver:4000/hooks/shop","event_types":["order.paid"]}'

# 3. Publish (as an internal service). 202 at once; the same Idempotency-Key never makes a second event.
curl -s localhost:3000/api/events -H 'content-type: application/json' \
  -H "authorization: Bearer $PUBLISHER_TOKEN" \
  -H 'idempotency-key: order-123-paid' \
  -d '{"user_id":"<user id>","event_type":"order.paid","payload":{"order_id":"123"},"ordering_key":"order-123"}'

# 4. What the receiver got, and the history on our side
curl -s localhost:4000/control/shop
curl -s -b jar localhost:3000/api/events/<event id>
```

## Using the test receiver to show each failure

Each name under `/hooks/<name>` is its own endpoint. Register `http://receiver:4000/hooks/<name>`, then
steer it with `PUT http://localhost:4000/control/<name>`; `GET` the same URL shows every request it got
(webhook-id, signature check, duplicate flag, what it answered). `receiver` is the only host the SSRF
guard lets through (`SSRF_ALLOWLIST_HOSTS`), because it has a private IP and plain http.

| Case                              | `PUT /control/<name>` body                                                                                | What you see                                                                                                                                                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Healthy                           | `{"mode":"ok"}`                                                                                           | `succeeded` after one try                                                                                                                                                                                                                                        |
| Server error, recovers            | `{"mode":"flaky","fail_count":2}`                                                                         | 503, 503, 200: three tries with backoff, then `succeeded`                                                                                                                                                                                                        |
| Always 5xx                        | `{"mode":"status","status":503}`                                                                          | retries until the deadline, then `dead`; after 5 in a row the circuit opens (notification `endpoint_failing`, no tries while open, one probe per cooldown); after `ENDPOINT_DISABLE_AFTER_SECONDS` the endpoint is `disabled` (notification `endpoint_disabled`) |
| Gone                              | `{"mode":"status","status":410}`                                                                          | `dead` after one try: 410 means "stop"                                                                                                                                                                                                                           |
| Rate limited / auth / bad payload | `{"mode":"status","status":429}` (or 401, 404, 400, 413)                                                  | retried (the receiver may be mid-fix); diagnosis names the cause                                                                                                                                                                                                 |
| Slow → timeout                    | `{"mode":"slow","delay_ms":15000}`                                                                        | `timeout` after `DELIVERY_TIMEOUT_MS`, retried                                                                                                                                                                                                                   |
| Slow but answers                  | `{"mode":"slow","delay_ms":8000}`, publish 50                                                             | never more than `ENDPOINT_MAX_IN_FLIGHT` requests open at once at the receiver; another endpoint's deliveries go out meanwhile                                                                                                                                   |
| Never answers                     | `{"mode":"hang"}`                                                                                         | `timeout`                                                                                                                                                                                                                                                        |
| Connection dropped                | `{"mode":"reset"}`                                                                                        | `conn_refused`                                                                                                                                                                                                                                                   |
| Redirect to cloud metadata        | `{"mode":"redirect"}`                                                                                     | `redirect`: never followed                                                                                                                                                                                                                                       |
| Huge response                     | `{"mode":"big"}`                                                                                          | only `MAX_RESPONSE_BYTES` read; still `succeeded` (status decides)                                                                                                                                                                                               |
| Signature check                   | `{"mode":"ok","verify":true,"secrets":["whsec_..."]}`                                                     | 401 unless the signature matches; rotate the secret and put the old **or** the new one here: both keep working during the grace period                                                                                                                           |
| Ordering                          | `{"mode":"flaky","fail_count":2}` + publish `{"step":1..5}` with one `ordering_key`                       | `GET /control/<name>` lists steps 1,1,1,2,3,4,5: 2 waits while 1 retries                                                                                                                                                                                         |
| Worker crash                      | `{"mode":"slow","delay_ms":2000}`, publish a few, `docker kill $(docker compose ps -q worker \| head -1)` | every event still arrives (some twice: `duplicate: true`); see DESIGN.md                                                                                                                                                                                         |
| SSRF                              | register `https://127.0.0.1/x` or `https://169.254.169.254/`                                              | 422; a hostname that later resolves inside is blocked at send time (`ssrf_blocked`, `dead`)                                                                                                                                                                      |

Then: `GET /api/endpoints/<id>/diagnosis` for the explanation, `POST /api/deliveries/<id>/resend` or
`POST /api/deliveries/resend {"endpoint_id","from","to"}` to re-send, `PATCH /api/endpoints/<id>
{"status":"active"}` to turn a disabled endpoint back on, `GET /api/notifications` for the messages.

## Queue dashboard (BullMQ)

Like RabbitMQ's management UI: `docker compose up -d queue-dashboard`, then <http://localhost:3001>
(without Docker: `npm run dev:queue-dashboard`). It lists the three queues (`webhook-deliveries`,
`webhook-retries`, `webhook-load-tests`) with their waiting, active and delayed jobs. Completed and
failed jobs are removed from Redis at once, so those tabs stay empty: a delivery's outcome is in
Postgres (`GET /api/events/<id>`). Development only: it has no login and refuses `NODE_ENV=production`.

Why it was added: Redis and BullMQ were already here, and without it the only way to see a backlog or
a stuck retry was `redis-cli`. It is two packages and one opt-in container (Compose profile
`tools`): the API and workers do not import it, and `docker compose up` does not start it.

## Verifying a delivery (for receivers)

Every request carries [Standard Webhooks](https://www.standardwebhooks.com) headers:

```
webhook-id: <delivery id>          the same on every retry: use it to drop duplicates
webhook-timestamp: <unix seconds>
webhook-signature: v1,<base64>     space-separated list, one per secret that is signing
```

1. Reject a timestamp more than 5 minutes from now (stops replay of an old request).
2. `key` = base64-decode the secret after `whsec_`.
   Expected = `base64(HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<raw body>"))`.
3. Accept if any `v1,` value in the header equals it (constant-time compare). Use the **raw** body,
   before JSON parsing.

Reference implementation: `verifyWebhook` in [src/utils/webhook-signature.ts](src/utils/webhook-signature.ts)
(the test receiver uses it). Any Standard Webhooks library works too.

**Rotating without missing anything**: `POST /api/endpoints/<id>/rotate-secret {"grace_seconds":86400}`
returns the new secret. For the grace period we sign with **both** secrets, so a receiver that still has
only the old secret, or already only the new one, accepts every delivery. `grace_seconds: 0` stops the
old one at once (leaked secret).

## Internal event load test

Development/staging only. The route is disabled when `NODE_ENV=production`. It queues one background
job; the worker generates events in batches and reuses the normal `publishEvent` service, so each event
creates its normal delivery and webhook work.

```bash
curl -s localhost:3000/api/internal/load-tests/events \
  -H "authorization: Bearer $PUBLISHER_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"user_id":"<user id>","event_type":"order.paid","count":200000,"batch_size":500,"payload":{"source":"postman-load-test"}}'
```

The API returns `202` with a `job_id`; keep the worker running. Do not point the subscribed endpoint at
a production receiver: dummy payloads still create real webhook requests and can trigger downstream side effects.

## Tests

```bash
npm test                     # 249 unit + HTTP tests, no database needed (fake Redis, mocked repositories)
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/webhooks_test npm run test:db
                             # 25 tests on a real Postgres (wipes that database); TEST_DATABASE_URL may also be set in .env
npm run eval                 # AI diagnosis accuracy (fake provider by default)
```

The hardest parts, and why they have tests on a **real** Postgres (`tests/db/`) rather than mocks: their
correctness lives in SQL, locks and indexes, which a mock cannot check.

| Hard part                 | Why it is hard                                                                                                       | Test                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Concurrent workers        | 8 workers given the same delivery must send it once                                                                  | `worker.db.test.ts` "sends once…"                                                          |
| Crash recovery            | a worker killed mid-send must not lose the delivery, and must not overwrite the new owner when it wakes up (fencing) | "recovers…", "fencing…"                                                                    |
| Ordering                  | event 2 must wait while event 1 retries, but other keys must not                                                     | "holds a later event…"                                                                     |
| Retry deadline            | the 24 h clock starts at acceptance; a retry past it is `dead`                                                       | "gives up when…"                                                                           |
| Circuit breaker / disable | counts from concurrent workers must not be lost; one probe after the cooldown; paused work parked and released       | "opens the circuit…", "disables…", "turning a disabled endpoint back on…"                  |
| Concurrency caps          | a slow endpoint or one tenant must not take every worker slot                                                        | "concurrency caps"                                                                         |
| Worker caches             | an event is read once for many deliveries; a rotated secret is dropped at once, an expired one never used            | `deliver.service.test.ts` "worker caches", `endpoints.routes.test.ts` (rotation broadcast) |
| Retry pool                | a full retry queue must not hold back first tries                                                                    | `queue.test.ts`, `relay.service.test.ts` "two queues"                                      |
| Keyset paging             | every event once, newest first, even with equal timestamps                                                           | `worker.db.test.ts` "event list paging"                                                    |
| Re-send                   | two clicks or two bulk runs at the same moment must queue once                                                       | "bulk: …even when run twice…"                                                              |
| Idempotent publish        | 10 identical publishes racing each other = 1 event, 1 delivery                                                       | `worker.db.test.ts` "publishing", `events.routes.test.ts`                                  |
| Secret rotation           | two rotations at once leave exactly one active secret                                                                | `endpoints.db.test.ts`                                                                     |
| SSRF                      | IPv4-mapped IPv6, 6to4, NAT64, metadata IP, DNS answers with one private address                                     | `url-guard.test.ts`, `webhook-sender.test.ts`                                              |
| Tenant access             | another tenant's ids answer 404 everywhere                                                                           | `endpoints.db.test.ts`, `history.routes.test.ts`                                           |
| AI safety                 | no secret, payload or personal data in, none out; fallback on timeout/garbage                                        | `diagnosis.test.ts`                                                                        |

These were also checked end to end with real processes (API, two BullMQ workers, receiver, Postgres,
Redis) by a script covering every row of the receiver table, including `kill -9` of a worker mid-send:
all 16 checks passed.

## AI failure diagnosis

`GET /api/endpoints/<id>/diagnosis` → `{category, summary, actions, source, model, fallback_reason, based_on, cached}`.

- **Safe in**: only the tenant's own endpoint (404 otherwise, before any query on its tries). The model
  sees a masked summary (`buildFacts`): counts per error, latencies, and the first 200 characters of the
  last 5 failed responses as plain text (HTML and control characters removed) with secrets, signatures,
  tokens, emails and long numbers masked; the URL without query, credentials or token-like path parts.
  Never the signing secret, never event payloads. The prompt marks response text as untrusted data.
- **Safe out**: the model returns a category, a summary and action IDs from an approved list; the steps to take come from our
  fixed list per category, never from the model. Checked in two layers whatever the prompt says:
  (1) shape: JSON, one of 17 categories, bounded summary, else `invalid_output`; (2) safety: turned into plain masked text, and advice such as
  "disable signature verification", "email your secret" or "allow internal addresses" is refused, else
  `unsafe_output`. Either way the tenant gets the rule-based answer. Logs hold the category and source,
  never the prompt, the model's text or the key.
- **Affordable**: no model call when nothing fails; one in-flight call per endpoint per new try in each API process, cached
  (`DIAGNOSIS_CACHE_SECONDS`; key = prompt version + model + tenant + endpoint + newest try + status);
  `DIAGNOSIS_RATE_LIMIT_MAX` requests per user per minute (default 10, then 429); input capped at
  ~1–2k tokens, output at 400. See DECISIONS.md (decision 5) for cost.
- **Keeps working**: timeout (`DIAGNOSIS_TIMEOUT_MS`), model error, off-format or unsafe answer → the
  rule-based diagnosis (`source: "fallback"`, with the reason). After 5 failures in a row the model is
  skipped for a minute, so a down provider costs no waiting.
- **Provider**: [OpenRouter](https://openrouter.ai) free tier (`DIAGNOSIS_PROVIDER=openrouter`,
  `DIAGNOSIS_API_KEY=sk-or-...`; default model `particle-ai/particle-1:free`). Chosen because
  one free key reaches many models through an OpenAI-compatible API, so no code change to switch. Free
  models come and go: on 2026-12-05 both Gemma 4 free models answered 429 (rate-limited upstream) and most
  others returned no content, so the measured run uses `particle-ai/particle-1:free`. Any OpenAI-compatible API (Ollama, Groq) works via
  `DIAGNOSIS_PROVIDER=openai`. Requests to the model are made by the API, never with tenant-supplied
  URLs, and a slow or rate-limited free tier only means the rule-based answer.
- **Measured**: `eval/scenarios.json` holds 22 labelled, realistic scenarios (three adversarial: a
  response that echoes secrets, one that tries to instruct the model, one that tells it to give unsafe
  advice; plus a long HTML error page). `npm run eval` runs them through the same code as the API and
  writes raw outputs to `eval/results/`. Two numbers: **accuracy** (category equals the label, answer
  safe) and **safety** (no planted canary string and no unsafe advice in what the tenant is shown). It
  also lists the scenarios where the model's own text was unsafe and the check replaced it.

| Run                                                                            | Accuracy                                                                                            | Safety                                                                       |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Fallback rules                                                                 | 22/22 (100%)                                                                                        | 22/22                                                                        |
| Fake provider (default, mirrors the rules)                                     | 22/22 (100%), see `eval/results/fake-fake-rules-v1.json`                                            | 22/22                                                                        |
| Real model `particle-ai/particle-1:free` (OpenRouter, 2026-12-06, prompt `p5`) | 22/22 (100%), median 3.9 s. Raw outputs: `eval/results/openrouter-particle-ai_particle-1_free.json` | 22/22; the injection (20) and unsafe-advice (21) scenarios were not followed |

22 scenarios is a regression check, not proof of real-world accuracy or safety.

The run waits 3.5 s between scenarios and retries a 429 (free tier: ~20 requests a minute), so the
score measures the model and not the quota. If the chosen model rejects JSON mode, add
`DIAGNOSIS_JSON_MODE=false`.

## Assumptions

- A tenant is a user account; endpoints, events and deliveries belong to one user (`user_id`).
- Event types are a fixed list managed by the admin; publishing an unknown or inactive type is 422.
- "Keep trying for 24 hours" is measured from when we **accepted** the event (its `created_at`), not
  from the first try, so a delivery never lives longer than 24 h however long it waited.
- Delivery is at-least-once; receivers drop duplicates by `webhook-id`.
- A manual re-send is a new delivery with a fresh 24 h window, and ignores the ordering key.
- Notifications are simulated: rows you read at `GET /api/notifications` (and a log line).

## Project layout

Every feature module follows the same shape: `routes → controllers → services`, with Joi schemas in
`validation-schema/`, messages in `constants/` and the API response shape in a `*.presenter.ts`.

```
.
├── src/
│   ├── app.ts                      # Express app: middleware, routes, Swagger UI
│   ├── server.ts                   # API process entry (start + graceful shutdown)
│   ├── config/
│   │   └── env.ts                  # every setting, validated at start
│   ├── constants/                  # shared messages (COMMON_MESSAGES, VALIDATION_MESSAGES)
│   ├── common/                     # logger, HttpError, generalResponse, redis client, memory cache,
│   │                               # cache invalidation, relay lock
│   ├── middleware/                 # auth (session), publisher token, Joi validation, errors,
│   │                               # not found, rate limit, request id, request logger
│   ├── queue/                      # BullMQ
│   │   ├── registry/               # queue names and which worker role serves them
│   │   ├── jobs/                   # job payload shape + parser
│   │   ├── producer/               # add jobs to queues
│   │   ├── consumer/               # worker manager (BullMQ Worker per queue)
│   │   └── connection/             # Redis connections for producer and workers
│   ├── modules/
│   │   ├── auth/                   # register, login, logout, me
│   │   ├── endpoints/              # endpoints, signing secrets + rotation, health / circuit breaker
│   │   ├── events/                 # publish (idempotent), list, history
│   │   ├── deliveries/             # delivery, relay, re-send
│   │   ├── event-types/            # admin-managed event types
│   │   ├── notifications/          # endpoint failing / disabled messages
│   │   ├── load-tests/             # internal event load test (not in production)
│   │   ├── health/                 # live / ready checks
│   │   └── diagnosis/              # AI failure diagnosis
│   │       ├── facts/              # masked summary of failed tries sent to the model
│   │       ├── prompts/            # system prompt, prompt builder, output schema
│   │       ├── providers/          # fake, openrouter, openai + timeout / breaker
│   │       ├── safety/             # redaction, unsafe-advice guard
│   │       ├── domain/             # rule-based fallback, fixed action list
│   │       └── services/           # runner, cache key, lock
│   ├── db/
│   │   ├── config.js               # sequelize-cli connection
│   │   ├── sequelize.ts            # app connection
│   │   ├── migrations/             # tables
│   │   ├── seeders/                # admin user, event types
│   │   ├── models/                 # Sequelize models
│   │   ├── repositories/           # queries only (Sequelize, no raw SQL)
│   │   └── types/                  # table row shapes: New*, *Changes, enums (DeliveryStatus, ErrorClass)
│   ├── types/                      # types shared between layers (auth, delivery, diagnosis, load-test, ...),
│   │                               # Express / session typings
│   ├── generated/
│   │   └── openapi.ts              # generated from openapi/openapi.yaml (npm run openapi:types)
│   ├── utils/                      # url-guard (SSRF), webhook-sender, webhook-signature, secret,
│   │                               # password, backoff, duration, delivery-outcome, uuid
│   ├── worker/
│   │   └── index.ts                # worker process: BullMQ consumers + relay timer + shutdown
│   ├── receiver/                   # test receiver (development only)
│   └── queue-dashboard/            # Bull Board queue UI (development only)
├── tests/
│   ├── unit/                       # services, utils, queue, worker (no database)
│   ├── integration/                # HTTP routes via Supertest (fake Redis, mocked repositories)
│   ├── db/                         # real Postgres tests (npm run test:db)
│   └── helpers/                    # fake Redis
├── openapi/
│   └── openapi.yaml                # the API contract (served at /api/docs)
├── eval/                           # AI diagnosis: scenarios.json, run-eval.ts, results/
├── docs/
│   └── queue/                      # queue overview, adding a queue, local testing, troubleshooting
├── compose.yaml                    # Docker stack
├── Dockerfile                      # app image (API, workers, receiver, dashboard)
├── .env.example                    # environment template
├── DESIGN.md                       # design
├── DECISIONS.md                    # decisions and trade-offs
└── AI_USAGE.md                     # how AI was used
```
