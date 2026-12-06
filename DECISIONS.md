# Architectural Decisions

Webhook Delivery Service — Backend Developer Assignment

## Overview

This document explains the architectural choices behind the service, the alternatives considered, their trade-offs, and the conditions under which the design should evolve. The primary goals are durable event acceptance, reliable delivery, tenant isolation, bounded resource consumption, and secure outbound HTTP requests.

Decisions 1–14 and 16–21 describe the documented architecture; Decision 15 is proposed. Decisions 22–27 distinguish documented mechanisms from proposed extensions. Accepted means selected in the documented design, not independently verified in source code. Future alternatives are not claims of implemented functionality.

Related documentation: [README.md](README.md) · [DESIGN.md](DESIGN.md) · [AI_USAGE.md](AI_USAGE.md) · [Queue documentation](docs/queue/README.md)

## Decision index

| Area | Decisions |
| --- | --- |
| Core architecture | 1, 17–19, 21 |
| Reliability | 2–4, 7, 14, 16, 20, 22, 25 |
| Performance | 6, 10, 11, 23, 24, 26 |
| Security | 8, 9, 12 |
| AI | 5 |
| Operations and evolution | 13, 15, 27 |

## Contents

1. [Durable state and queue dispatch](#1-durable-state-and-queue-dispatch)
2. [Delivery semantics](#2-delivery-semantics)
3. [Ordering](#3-ordering)
4. [Endpoint isolation](#4-endpoint-isolation)
5. [AI failure diagnosis](#5-ai-failure-diagnosis)
6. [Caching and invalidation](#6-caching-and-invalidation)
7. [Idempotency](#7-idempotency)
8. [SSRF protection](#8-ssrf-protection)
9. [Signing and secret rotation](#9-signing-and-secret-rotation)
10. [Database efficiency](#10-database-efficiency)
11. [Horizontal scaling and backpressure](#11-horizontal-scaling-and-backpressure)
12. [Authentication and tenant isolation](#12-authentication-and-tenant-isolation)
13. [Observability and delivery history](#13-observability-and-delivery-history)
14. [Graceful shutdown and crash recovery](#14-graceful-shutdown-and-crash-recovery)
15. [Data retention and storage lifecycle](#15-data-retention-and-storage-lifecycle)
16. [Infrastructure failure and recovery](#16-infrastructure-failure-and-recovery)
17. [Application architecture and asynchronous processing](#17-application-architecture-and-asynchronous-processing)
18. [Transactional fan-out](#18-transactional-fan-out)
19. [Queue payload size and lifecycle](#19-queue-payload-size-and-lifecycle)
20. [Retry scheduling and jitter](#20-retry-scheduling-and-jitter)
21. [Database and broker selection](#21-database-and-broker-selection)

22. [Recovery relay coordination](#22-recovery-relay-coordination)
23. [Database connection management](#23-database-connection-management)
24. [HTTP connection management](#24-http-connection-management)
25. [Manual replay](#25-manual-replay)
26. [Tenant fairness and resource isolation](#26-tenant-fairness-and-resource-isolation)
27. [Capacity planning](#27-capacity-planning)

## 1. Durable state and queue dispatch

**Status:** Accepted (documented design)

**Problem.** Repeated polling and synchronous delivery would couple API latency to receiver latency.

**Options.** PostgreSQL-only polling with `FOR UPDATE SKIP LOCKED`; queue-only persistence using BullMQ, SQS or Kafka; or PostgreSQL-backed delivery state with queue dispatch and a recovery relay.

**Decision.** PostgreSQL is the source of truth; BullMQ dispatches delivery IDs. Events and deliveries are written in the same publish transaction. Acceptance means durable database persistence, not successful queue insertion. A crash between commit and enqueue is recoverable through the relay, which re-enqueues eligible work.

BullMQ reuses Redis, already required for sessions, and provides push dispatch, delayed jobs and deterministic job IDs. History, ordering, re-send and health remain in SQL. Fresh attempts and retries use separate queues and worker pools. Redis Pub/Sub distributes signing-secret invalidations.

**Implementation flow.** Persist event and fan-out rows in one transaction; after commit, dispatch lightweight jobs containing delivery identity. The relay repairs missing dispatches.

**Architectural impact.** API latency excludes outbound HTTP; queue memory scales with job metadata rather than duplicated payloads. Transactional fan-out still scales with subscriber count.

**Trade-offs.** This requires a relay and coordination between two systems, but avoids a distributed commit. Separate pools protect fresh worker capacity, not shared database or Redis capacity.

**Would change my mind.** If Redis becomes the bottleneck, evaluate PostgreSQL-only dispatch using the existing claim query. At substantially higher scale, evaluate Kafka partitioning by endpoint, while preserving ordering, retry and recovery semantics. Estimate broker demand from event rate, average fan-out, retry amplification and measured Redis operations per attempt. Include session, cache and relay traffic separately. No measured throughput is claimed.

## 2. Delivery semantics

**Status:** Accepted (documented design)

**Problem.** Concurrent workers and ambiguous HTTP timeouts can cause lost work or stale writes.

**Options.** Exactly-once coordination with receivers; at-most-once delivery; or at-least-once delivery with leases and fencing.

**Decision.** Use at-least-once processing with bounded retries and possible duplicate HTTP requests. An HTTP timeout cannot establish whether a receiver processed the request. A stable `webhook-id` lets receivers deduplicate retries. Workers claim deliveries using `locked_until`; each claim also increments `lease_version`, and a result is recorded only if both the owner (`locked_by`) and the `lease_version` still match the claim. `attempt_count` increases at claim time, including attempts interrupted by crashes.

**Implementation flow.** Claim, commit, send outside the transaction, then record the result with an ownership check.

**Architectural impact.** Short lock duration and recoverable ownership; duplicate external requests remain possible.

**Trade-offs.** Fencing prevents stale database updates, not duplicate external HTTP effects. Recovery may wait for lease expiry. Retries are bounded by the 24-hour delivery deadline; successful receipt is not guaranteed for permanently unavailable endpoints.

**Would change my mind.** For customers unable to deduplicate, negotiate idempotent receiver APIs and evaluate lease tuning rather than promise exactly-once HTTP delivery.

## 3. Ordering

**Status:** Accepted (documented design)

**Problem.** Global ordering would serialize unrelated work.

**Options.** A queue or partition per ordering key; serialize all work per endpoint; or a per-endpoint, per-key claim gate.

**Decision.** Assign a sequence number per tenant and ordering key using a row-locked counter in the publish transaction. A delivery can be claimed only when no earlier open delivery exists for the same endpoint and key. This preserves claim eligibility order without blocking healthy endpoints or unordered events; it does not guarantee receiver-side processing order after ambiguous timeouts. A dead predecessor releases the next delivery. Manual re-sends are unordered and receive a fresh delivery window.

**Implementation flow.** Use the tenant/key counter and endpoint/key claim gate only for ordered events.

**Architectural impact.** Independent keys and endpoints can progress concurrently; hot keys remain serialized.

**Trade-offs.** Hot keys serialize on the counter. Releasing a dead predecessor permits an observable gap rather than blocking the key indefinitely.

**Would change my mind.** Offer strict stop-on-failure semantics if customers require them. Evaluate key partitioning if counter contention becomes material.

## 4. Endpoint isolation

**Status:** Accepted (documented design)

**Problem.** Failing and slow receivers consume shared worker slots.

**Options.** Dedicated queues per endpoint; rate limits alone; or shared queues with circuit breakers, concurrency caps and automatic disabling.

**Decision.** Maintain endpoint health in PostgreSQL and update it atomically with attempt results. Five consecutive failures open the circuit; a cooldown permits a single probe. Sustained failure can disable the endpoint and create a notification. Re-enabling resets health; bulk re-send can recover failed work. HTTP 410 and blocked internal destinations terminate delivery; other 4xx responses may be retried within the deadline.

Healthy but slow endpoints are controlled through per-endpoint and per-tenant in-flight caps checked during claims. Waiting work remains durable in PostgreSQL.

**Implementation flow.** Use five-failure breaker, cooldown probe, endpoint disable, and best-effort endpoint/tenant admission checks.

**Architectural impact.** Fewer futile requests and retry-related writes; healthy endpoints retain more capacity. Caps do not reduce the number of accepted events.

**Trade-offs.** Fixed caps may underutilize fast receivers. Retrying persistent client errors consumes resources. Isolation benefits are design reasoning, not measured throughput.

**Would change my mind.** Introduce adaptive concurrency and gradual recovery when observed receiver latency and capacity justify it.

## 5. AI failure diagnosis

**Status:** Accepted (documented design)

**Problem.** Repeated diagnosis calls consume tokens, time and provider capacity.

**Options.** Send raw attempts to a model; use deterministic rules only; or use a masked summary, constrained model output and rule-based fallback.

**Decision.** Build a bounded summary containing error counts, latency, short excerpts from five failed responses and a sanitized URL. Signing secrets and event payloads are excluded. Mask secrets, signatures, tokens, emails and long numbers; treat receiver text as untrusted. The model returns `{category, summary, action_ids, evidence_ids}`: one of 17 categories (including `unknown`), a short summary, and only action IDs from a fixed approved list. Validate shape and safety, sanitize output, and turn the action IDs into reviewed fix steps from `action-catalog.ts`; the model never writes the steps itself. The fallback is `diagnosis-rules.ts`, which uses the status code, error class and masked response text. Unsafe, invalid or unavailable model responses fall back to rules. The model has no role in delivery state changes or database administration. It must have no SQL, mutation, shell or webhook execution tools. Receiver text is evidence, never an instruction; schema checks and approved actions are defense in depth, not proof against injection.

Cache results using prompt version, model, tenant, endpoint, newest attempt and status. A new attempt can invalidate the effective cache key before TTL expiry. Per-user limits (10 requests/minute by default) and per-process in-flight coalescing reduce cost. Five consecutive provider failures trigger a one-minute per-process breaker. Input is approximately 1–2k tokens and output is bounded at 400 tokens.

OpenRouter is used for evaluation; OpenAI-compatible providers are alternatives. Production provider retention and privacy settings require verification. At 5,000 calls/day and approximately 2k tokens/call, usage is roughly 10 million tokens/day; actual cost depends on provider pricing and output usage.

**Evaluation.** The documented 22-scenario regression suite includes adversarial inputs. The supplied README reports 20/22 classification accuracy and 22/22 safety for rules, the fake provider and `particle-ai/particle-1:free` (OpenRouter, 2026-12-05). This conflicts with the supplied decisions draft, which reports 22/22 accuracy. Verify the raw evaluation artifacts and prompt version before submission. No model superiority is established. These results are a regression check and do not prove real-world accuracy or safety.

**Implementation flow.** Mask bounded evidence, cache by evidence version, coalesce requests per API process, and fall back to reviewed rules.

**Architectural impact.** Cache hits avoid provider calls; bounded evidence reduces token consumption. New evidence can trigger a new call; cache hits may still require database reads.

**Trade-offs.** Response excerpts provide useful evidence but introduce residual privacy and prompt-injection risk. Rules-only is cheaper and deterministic; rules-first routing requires a reliable uncertainty criterion. An `unknown` category lets the model say the evidence is insufficient instead of guessing.

**Would change my mind.** Prefer rules-only diagnosis if a broader evaluation does not demonstrate meaningful model benefit. Any model-generated action text would require separate safety validation before adoption.

## 6. Caching and invalidation

**Status:** Accepted (documented design)

**Problem.** Fan-out repeatedly reads identical event payloads and signing configuration.

**Options.** Read all data from PostgreSQL on every attempt; cache everything in Redis; or use bounded local worker caches and shared Redis facilities.

**Decision.** Reuse event data and signing configuration in worker memory. Redis stores sessions and diagnosis results and broadcasts secret invalidations. PostgreSQL remains authoritative. Short TTLs limit stale data when Pub/Sub messages are missed. Ownership, ordering, deadlines and health are not delegated to caches.

**Implementation flow.** Cache event data and signing configuration locally; invalidate signing entries through Redis Pub/Sub and TTL. Redis is used separately for sessions and diagnosis results. The supplied design specifies a 500-entry event cache, a 64 KB cacheable body limit, 60-second body TTL and 30-second signing-secret TTL. These are documented settings, not runtime measurements.

**Architectural impact.** For 100 deliveries on one worker within the TTL, a warm event cache can replace 100 payload reads with one initial read (99 avoided). Across W workers, ideal cold reads are W, assuming no eviction or simultaneous misses. Claims and outcome writes remain necessary. Lower read demand can reduce connection pressure; this is an illustration, not a measured result.

**Trade-offs.** Local caches reduce repeated reads but are not globally coherent. Pub/Sub is not durable; immediate secret revocation needs particular attention to stale cached secrets. Redis is not a general second-level cache for every database entity.

**Would change my mind.** Evaluate bounded LRU caches, versioned entries or stronger revocation checks if memory usage or invalidation latency becomes problematic.

## 7. Idempotency

**Status:** Accepted (documented design)

**Problem.** Publisher retries and relay races can create redundant work.

**Options.** Accept duplicate publishes; deduplicate using Redis alone; or enforce durable publish idempotency and stable delivery identifiers.

**Decision.** Use `Idempotency-Key` for publishing, deterministic BullMQ job IDs per delivery attempt, atomic worker claims and stable `webhook-id` values across retries. PostgreSQL protects logical event creation even when queue entries disappear. Manual re-send creates a new delivery identity.

**Implementation flow.** Use durable publish idempotency, deterministic job IDs and stable delivery IDs.

**Architectural impact.** Avoid duplicate logical events and fan-out writes; avoid redundant queue jobs while their IDs exist. Database claims remain necessary after job cleanup.

**Trade-offs.** Idempotency at one boundary does not guarantee exactly-once effects at another. Receivers must deduplicate their own side effects.

**Would change my mind.** Introduce explicit idempotency retention aligned with publisher retry windows and verify concurrent duplicate and conflicting-payload tests. The supplied DESIGN.md describes equivalent requests returning the existing event and conflicting requests being rejected; confirm the HTTP 409 mapping and fingerprint fields in code.

## 8. SSRF protection

**Status:** Accepted (documented design)

**Problem.** Untrusted destinations and large or hanging responses threaten internal services and worker capacity.

**Options.** Registration-only URL validation; network firewall alone; or validation at registration and send time with production network defense in depth.

**Decision.** Treat customer URLs as untrusted. Reject private, loopback, metadata and restricted IPv4/IPv6 destinations, including unsafe DNS answers. Revalidate before sending, do not follow redirects, and bound HTTP timeouts and response sizes. Development allowlists are prohibited in production.

**Implementation flow.** Validate destinations at registration and connection time, reject redirects and enforce bounded response size and timeout. The actual socket must use a validated IP while preserving the original hostname for Host and TLS verification; verify this in transport tests.

**Architectural impact.** Limits memory and socket occupancy and reduces exposure to internal destinations; DNS validation costs additional work.

**Trade-offs.** DNS validation adds overhead. DNS rebinding protection requires ensuring the actual connection uses a validated destination; network-level egress restrictions provide additional protection and should be verified in deployment.

**Would change my mind.** Evaluate a dedicated egress proxy for centralized destination enforcement and connection management.

## 9. Signing and secret rotation

**Status:** Accepted (documented design)

**Problem.** Static secrets make credential rotation disruptive.

**Options.** Unsigned requests; static secrets; or Standard Webhooks-compatible signatures with encrypted, rotatable secrets.

**Decision.** Use HMAC-SHA256 over the delivery ID, timestamp and raw body. Send `webhook-id`, `webhook-timestamp` and `webhook-signature`. Encrypt signing secrets at rest. During rotation, sign with both valid secrets within the grace period and invalidate worker caches. Receivers verify signatures with constant-time comparison, enforce timestamp tolerance and deduplicate delivery IDs.

**Implementation flow.** Use encrypted secrets and overlapping signatures during the grace period; invalidate cached configuration.

**Architectural impact.** Receivers can migrate without intentionally interrupting delivery; extra signatures and invalidation introduce overhead.

**Trade-offs.** Overlapping secrets complicate lifecycle management. Zero-grace revocation must account for missed invalidation and in-flight requests.

**Would change my mind.** Evaluate managed KMS, encryption-key versioning and stronger immediate revocation guarantees for enterprise requirements.

## 10. Database efficiency

**Status:** Accepted (documented design)

**Problem.** Repeated reads, long transactions and deep offset pagination increase database pressure.

**Options.** Unrestricted ORM access; Redis-only delivery state; or targeted PostgreSQL queries and short transactions with caching.

**Decision.** Use transactional event creation, atomic claims, repository queries, index-supported scheduling, keyset pagination and cached event reuse. Keep outbound HTTP outside database transactions. Relay processing should remain bounded to avoid overwhelming the database.

**Implementation flow.** Use targeted repository queries, cache immutable event data, keep network I/O outside transactions and paginate with a stable keyset.

**Architectural impact.** Shorter connection and lock occupancy; keyset pagination avoids scanning and discarding large offsets when supported by indexes. Writes for claims, outcomes and health remain unavoidable.

**Trade-offs.** Durable attempt history and state transitions necessarily generate writes. Caching reduces repeated reads but cannot eliminate correctness-critical writes.

**Would change my mind.** Use measured query plans, lock contention and connection utilization to evaluate pooling, partitioning, archival, read replicas and batching of non-critical writes.

## 11. Horizontal scaling and backpressure

**Status:** Accepted (documented design)

**Problem.** Unbounded concurrency can saturate sockets, Redis and PostgreSQL.

**Options.** One large worker; dedicated workers per tenant; or shared horizontally scalable worker pools with bounded concurrency.

**Decision.** Separate API processes, fresh-delivery workers and retry workers. Workers share queues and coordinate ownership through PostgreSQL. The documented defaults are:

| Limit                       |      Value |
| --------------------------- | ---------: |
| Worker concurrency          |         20 |
| Endpoint in-flight requests |         10 |
| Tenant in-flight requests   |        100 |
| HTTP timeout                | 10 seconds |
| Delivery lease              | 60 seconds |
| Delivery deadline           |   24 hours |

**Implementation flow.** Separate API and worker processes, fresh and retry pools, and enforce worker concurrency and check best-effort endpoint and tenant limits.

**Architectural impact.** Scale processing independently; bound in-flight requests and isolate slow receivers. More replicas increase total possible concurrency and dependency demand.

**Trade-offs.** More workers increase Redis operations, database connections and outbound network demand. Endpoint and tenant caps are best-effort: concurrent claims can exceed them unless admission is made atomic across workers. They do not bound accepted backlog or per-tenant storage consumption.

**Would change my mind.** Evaluate queue sharding, admission quotas, adaptive concurrency and autoscaling based on oldest-job age and dependency saturation. Validate capacity through load tests before claiming production throughput.

## 12. Authentication and tenant isolation

**Status:** Accepted (documented design)

**Problem.** Shared infrastructure must not expose another tenant’s resources.

**Options.** Shared authentication for all callers; network trust; or separate authentication and authorization boundaries.

**Decision.** Tenants use Redis-backed sessions, internal publishers use a dedicated bearer token, and administrators manage event types through admin authorization. Tenant resources are scoped by `user_id`; cross-tenant resource access returns 404. Tenant sessions do not authorize internal publishing.

**Implementation flow.** Scope queries by user_id and separate publisher credentials from tenant sessions.

**Architectural impact.** Shared infrastructure avoids per-tenant deployment overhead while enforcing logical isolation; Redis-backed sessions support multiple API replicas.

**Trade-offs.** A shared publisher token has limited service-level identity and a broad compromise impact. Redis outages can affect session availability.

**Would change my mind.** Introduce scoped service identities, independent credential rotation and granular publishing permissions as integrations grow. Verify cookie and CSRF protections for production deployment.

## 13. Observability and delivery history

**Status:** Accepted (documented design)

**Problem.** Keeping completed jobs in Redis duplicates durable history.

**Options.** Logs only; retain all BullMQ jobs; or durable SQL history with operational queue visibility.

**Decision.** Store delivery outcomes, attempt history, failure classifications, latency and retry state in PostgreSQL. Remove completed and failed BullMQ jobs from Redis. Use structured logs, health endpoints and the optional development queue dashboard for operational visibility. Notifications are simulated database records and log entries.

**Implementation flow.** Remove terminal queue jobs and retain attempt history in PostgreSQL; use the dashboard for live queue state.

**Architectural impact.** Reduces Redis history memory growth; database history remains queryable and supports diagnosis and resend.

**Trade-offs.** Durable history increases write volume and storage. The development dashboard is not an authenticated production monitoring solution.

**Would change my mind.** Introduce centralized logging, metrics, tracing and alerting. Track queue age, success rate, retry rate, claim latency, worker utilization and dependency health.

## 14. Graceful shutdown and crash recovery

**Status:** Accepted (documented design)

**Problem.** Deployments and crashes interrupt active work.

**Options.** Immediate termination; indefinite draining; or graceful draining backed by durable lease recovery.

**Decision.** Use graceful worker shutdown, bounded HTTP requests, leases, fencing and relay recovery. Stop taking new work during shutdown and allow active work to finish within the deployment's shutdown budget. Unfinished work remains recoverable after lease expiry.

**Implementation flow.** Drain workers gracefully and recover unfinished work via leases and relay.

**Architectural impact.** Reduces avoidable retries during deployment; forced termination still permits duplicate requests.

**Trade-offs.** Forced termination can cause duplicate delivery and delayed recovery. The deployment grace period must be coordinated with HTTP timeout and worker shutdown behavior.

**Would change my mind.** Evaluate lease renewal and coordinated draining if longer requests or frequent deployments justify the complexity.

## 15. Data retention and storage lifecycle

**Status:** Proposed

**Problem.** History grows continuously and can increase index and backup costs.

**Options.** Retain all history indefinitely; delete immediately after completion; or configurable retention and archival.

**Proposed decision.** Separate active delivery state, recent history, archived history and expired data. Preserve active deliveries and idempotency records for their required windows. Run bounded background cleanup and consider time-based partitioning when volume warrants it.

**Implementation flow.** Proposed: bounded cleanup, retention windows and archival; protect active and idempotency records.

**Architectural impact.** Expected lower long-term storage and maintenance pressure; not implemented or benchmarked.

**Trade-offs.** Short retention reduces storage cost but limits investigation and re-send capabilities. Archival adds operational complexity and must respect privacy and audit requirements.

**Would change my mind.** Set retention periods only after agreeing on customer, compliance and operational requirements.

## 16. Infrastructure failure and recovery

**Status:** Accepted (documented design)

**Problem.** Queue and database failures have different consequences.

**Options.** Reject all work during Redis outages; buffer in process memory; or acknowledge only durable database acceptance and recover dispatch independently.

**Decision.** Keep PostgreSQL persistence independent of successful queue insertion. Use the relay to recover missing eligible jobs and leases to recover interrupted work. Liveness and readiness checks expose process and dependency status.

| Failure                                 | Expected behavior                                           |
| --------------------------------------- | ----------------------------------------------------------- |
| PostgreSQL unavailable                  | Do not acknowledge events that cannot be persisted          |
| Redis unavailable after database commit | Recover dispatch through the relay                          |
| Worker crash                            | Recover after lease expiry; duplicates remain possible      |
| Receiver unavailable                    | Retry within deadline; apply breaker and isolation policies |
| AI provider unavailable                 | Return rule-based diagnosis                                 |
| Missed cache invalidation               | Short TTL bounds stale cache lifetime                       |

**Implementation flow.** Persist before acknowledgement; recover dispatch from SQL when Redis returns.

**Architectural impact.** Avoids requiring an atomic commit across two systems; Redis-dependent middleware may still reject requests before persistence.

**Trade-offs.** Durable acceptance does not mean all routes remain available during Redis outages: sessions, rate limiting and readiness can still prevent requests from reaching the publish transaction. Database durability also depends on deployment and backup configuration.

**Would change my mind.** Introduce PostgreSQL high availability, Redis failover, tested backups, point-in-time recovery and explicit recovery objectives when availability requirements justify them.

## 17. Application architecture and asynchronous processing

**Status:** Accepted (documented design)

**Problem.** Synchronous outbound requests tie API latency and availability to customer servers.

**Options.** Synchronous HTTP delivery in the API; independently deployed microservices; or modular Node.js application with separate API and worker processes.

**Decision.** Use the modular application with independent API and worker entry points.

**Implementation flow.** Publish requests persist work and return 202; workers perform external HTTP independently.

**Architectural impact.** Slow receivers do not occupy publish request slots. API and worker replicas can scale separately without introducing service-to-service orchestration.

**Trade-offs.** Shared code and infrastructure still couple releases and dependency capacity.

**Would change my mind.** Split services only when independent ownership or deployment requirements justify it.

## 18. Transactional fan-out

**Status:** Accepted (documented design)

**Problem.** An accepted event must not lose its subscribed deliveries if dispatch fails.

**Options.** Create deliveries synchronously in the publish transaction; or persist an event and fan out asynchronously.

**Decision.** Create event and subscribed delivery rows atomically at acceptance.

**Implementation flow.** The relay can discover every committed delivery even if enqueue fails.

**Architectural impact.** Simple recovery and consistent subscription fan-out; no separate fan-out job is required.

**Trade-offs.** Large subscriber counts increase transaction size, write amplification and publish latency.

**Would change my mind.** Move to durable batched asynchronous fan-out if measured publish latency becomes unacceptable; preserve subscription snapshot semantics and idempotency.

## 19. Queue payload size and lifecycle

**Status:** Accepted (documented design)

**Problem.** Duplicating event bodies and retaining terminal jobs increases Redis memory usage.

**Options.** Store full event bodies in each job; or dispatch delivery identifiers and retrieve authoritative data as needed.

**Decision.** Use lightweight jobs and remove completed and failed jobs from Redis.

**Implementation flow.** Workers retrieve required data from PostgreSQL or local cache; the database retains history.

**Architectural impact.** Avoid repeated payload copies in Redis and reduce queue network and storage overhead.

**Trade-offs.** Cold cache misses require SQL reads; Redis memory still grows with pending backlog.

**Would change my mind.** Consider queue sharding or dedicated Redis when measured memory or operation throughput warrants it.

## 20. Retry scheduling and jitter

**Status:** Accepted (documented design)

**Problem.** Immediate or synchronized retries can overwhelm unhealthy receivers.

**Options.** Immediate retries; fixed intervals; or scheduled backoff with jitter.

**Decision.** Use configured increasing retry delays with ±10% jitter, bounded by the 24-hour deadline. A valid, applicable receiver `Retry-After` value can extend the scheduled delay, subject to the delivery deadline. Persist the next eligible time before enqueueing a delayed retry.

**Implementation flow.** Default schedule: 10s, 30s, 2m, 10m, 30m, 1h, 2h, 4h; repeat the final interval until the deadline.

**Architectural impact.** Spreads retry demand and reduces synchronized bursts of outbound requests and database updates.

**Trade-offs.** Recovery may wait until the next scheduled retry; jitter does not guarantee a uniform workload.

**Would change my mind.** Evaluate adaptive delays if needed; this is not claimed as implemented.

## 21. Database and broker selection

**Status:** Accepted (documented design)

**Problem.** The system needs durable relational state and delayed background execution without unnecessary infrastructure.

**Options.** MongoDB or Redis-only state versus PostgreSQL; RabbitMQ, Kafka, SQS or BullMQ for dispatch.

**Decision.** Use PostgreSQL with Sequelize and BullMQ on existing Redis.

**Implementation flow.** SQL transactions, constraints and row locks support ownership, idempotency and ordering. BullMQ provides delayed jobs and Node.js worker integration.

**Architectural impact.** Avoid introducing another broker for the assignment; retain queryable durable history and delayed retry scheduling.

**Trade-offs.** PostgreSQL write load and Redis throughput can become bottlenecks. Kafka requires explicit retry scheduling and partition strategy; RabbitMQ and SQS have different operational and delivery semantics.

**Would change my mind.** Revisit broker and database topology based on measured workload, not technology popularity.

## 22. Recovery relay coordination

**Status:** Accepted (documented design)

**Problem.** Multiple relay instances can scan the same backlog, increasing database and queue load.

**Decision.** The documented design uses periodic reconciliation, bounded keyset scans, Redis coordination and deterministic job IDs. PostgreSQL claims remain the correctness boundary. Recover expired leases and enqueue eligible fresh or retry jobs; expire overdue work instead of dispatching it.

**Trade-offs.** Redis coordination reduces redundant work but is not a durable ownership guarantee. Queue outages delay dispatch until recovery.

**Validation.** Stop Redis after a committed publish, restore it, and verify recovery; run competing relays and check that stale claims cannot overwrite results.

**Revisit when.** Scan lag or database contention justifies a dedicated or sharded relay.

## 23. Database connection management

**Status:** Proposed

**Problem.** API and worker replicas multiply connection demand.

**Proposed decision.** Establish explicit per-process pool budgets, reserve administrative capacity and keep transactions short. Evaluate PgBouncer only if measurements justify it. The supplied design already separates outbound HTTP from transactions; pool sizing is not independently verified.

**Trade-offs.** Smaller pools can increase wait time; larger pools can overload PostgreSQL.

**Validation.** Measure pool wait time, active connections, query latency and lock waits while scaling workers.

## 24. HTTP connection management

**Status:** Accepted (documented design)

**Problem.** Repeated connection setup and slow receivers consume sockets and time.

**Decision.** The supplied design describes HTTP keep-alive, a 10-second timeout, a 64 KB response limit and destination validation. Reuse connections only within safe destination and TLS boundaries.

**Trade-offs.** Connection reuse saves setup work but requires bounded socket pools and safe handling of DNS changes. Exact pool limits require code verification.

**Validation.** Test slow, oversized and redirecting responses, connection reuse and blocked destinations.

## 25. Manual replay

**Status:** Accepted (documented design)

**Problem.** Operators need to recover failed deliveries without erasing history.

**Decision.** Keep the original terminal delivery and attempts. A manual resend creates a new delivery identity and deadline; it is unordered under the documented policy. Automatic retries retain the original webhook ID.

**Trade-offs.** A new identity can cause new receiver-side effects. Replay must be authorized and deliberate.

**Validation.** Verify tenant ownership, original history preservation, new identity and deadline.

## 26. Tenant fairness and resource isolation

**Status:** Proposed

**Problem.** A noisy tenant or large queue backlog can consume shared resources despite in-flight admission checks.

**Proposed decision.** Evaluate per-tenant admission quotas, backlog limits and fair scheduling. Separate queue Redis from session/cache Redis if contention warrants it. Do not claim strict fairness or resource isolation in the current deployment.

**Trade-offs.** Additional quotas and infrastructure increase complexity and may reduce utilization.

**Validation.** Compare healthy tenant latency during a noisy-tenant workload and measure Redis memory and database saturation.

## 27. Capacity planning

**Status:** Proposed

**Problem.** Worker concurrency alone cannot establish sustainable throughput.

**Proposed decision.** Measure publish latency, delivery throughput, retry amplification, queue age, SQL load and Redis operations using representative fan-out and receiver latency distributions.

**Trade-offs.** Synthetic tests may not reflect real traffic; repeat tests with failures and multiple replicas.

**Validation.** Report workload, configuration, duration, latency percentiles, errors and resource utilization. Set scaling thresholds from observed results rather than assumptions.

## Architecture flow

```mermaid
flowchart TD
    P[Internal publisher] --> A[API and publishing service]
    A --> TX[Transaction: create event and subscribed deliveries]
    TX --> DB[(PostgreSQL)]
    TX -->|After successful commit| PR[Queue producer]
    PR --> FQ[BullMQ fresh queue]
    FQ --> FW[Fresh workers]
    RQ[BullMQ delayed retry queue] --> RW[Retry workers]
    FW --> CL[Atomic claim and lease]
    RW --> CL
    CL <-->|Eligibility and ownership| DB
    CL --> C[Local payload and secret caches]
    C -->|Cache miss| DB
    C --> H[Sign and send secure HTTP request]
    H --> E[Customer endpoint]
    H --> O{Delivery outcome}
    O -->|Success| S[Persist succeeded]
    O -->|Terminal failure| D[Persist dead]
    O -->|Retryable failure| N[Persist pending and next attempt]
    S --> DB
    D --> DB
    N --> DB
    N -->|After successful fenced commit| RP[Retry producer]
    RP --> RQ
    DB --> R[Recovery relay]
    R -->|Eligible fresh work| FQ
    R -->|Eligible retry work| RQ
```

The publisher creates an event once. Each subscribed endpoint receives its own delivery record. Only failed, eligible deliveries are retried; the entire event is not republished. PostgreSQL does not push jobs itself: application producers and the relay perform dispatch. The API acknowledges durable acceptance with HTTP 202, not successful receipt. AI diagnosis is a separate on-demand path described in DESIGN.md.


## Performance validation plan

| Metric                                                  | Why measure it                                            |
| ------------------------------------------------------- | --------------------------------------------------------- |
| Publish latency p50/p95/p99                             | Verify acceptance remains independent of receiver latency |
| SQL reads per delivery and cache hit rate               | Quantify actual cache savings across replicas             |
| SQL writes per attempt, lock waits and pool utilization | Identify durable-state bottlenecks                        |
| Oldest queued job age by pool                           | Verify retry isolation and detect backlog                 |
| Endpoint and tenant in-flight counts                    | Verify concurrency caps under competing workloads         |
| Redis memory and operations per second                  | Identify dispatch and backlog limits                      |
| Duplicate attempts and recovery latency                 | Validate crash recovery semantics                         |
| Diagnosis cache hit rate and provider calls             | Quantify AI cost and latency savings                      |

These are proposed measurements, not reported benchmark results. Compare equivalent workloads with caching enabled and disabled, healthy and failing endpoints, and multiple worker counts. Do not infer throughput from concurrency limits alone.

## Future architecture evolution

| Trigger                            | Candidate change                                  |
| ---------------------------------- | ------------------------------------------------- |
| Database connection saturation     | PgBouncer and pool tuning                         |
| Large transactional fan-out        | Durable batched fan-out                           |
| Redis contention between workloads | Dedicated queue and cache Redis instances         |
| Hot ordering keys                  | Key partitioning                                  |
| Growing history                    | Retention, partitioning and archival              |
| Persistent queue lag               | Queue sharding and lag-based autoscaling          |
| Uneven tenant demand               | Tenant-aware fair scheduling and admission quotas |
| Availability requirements          | PostgreSQL HA, Redis failover and tested recovery |
| Outbound security requirements     | Dedicated egress gateway                          |

These changes are candidates, not implemented features. Adopt them only when workload evidence or operational requirements justify the additional complexity.

## Architectural principles

- Persist before acknowledging acceptance.
- Prefer recoverable failures over silent loss.
- Make idempotency explicit at every boundary.
- Cache for performance, not authoritative ownership.
- Bound external requests, concurrency, retries and resource usage.
- Isolate tenants and failing endpoints.
- Treat customer-controlled data as untrusted.
- Keep AI advisory and independently validated.
- Measure bottlenecks before introducing infrastructure complexity.

## Validation and limitations

The documented test strategy covers concurrent claims, crash recovery, fencing, ordering, retry deadlines, circuit breakers, concurrency caps, cache invalidation, idempotency, secret rotation, SSRF, tenant isolation and AI safety. See [README.md](README.md) for test commands and reported results. Capacity estimates are design assumptions rather than production benchmarks. Proposed improvements in this document should not be interpreted as implemented features.
