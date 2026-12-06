# Webhook Delivery Service

## System Architecture & Technical Design

**Project:** Backend Engineering Assignment  
**Architecture:** Multi-tenant, asynchronous webhook delivery platform  
**Technology stack:** Node.js, TypeScript, Express, PostgreSQL 16, Redis 8, BullMQ, Sequelize, Joi

## 1. System Overview

The Webhook Delivery Service reliably distributes business events from trusted internal services to customer-managed HTTP endpoints. It centralizes event ingestion, subscription resolution, secure delivery, retries, recovery and operational monitoring.

### 1.1 What is an internal publisher?

An internal publisher is a trusted backend service that generates business events and submits them to the webhook platform. It is not a message broker or a separate component that this assignment must implement.

For example, an e-commerce Payment Service may publish `order.paid` after a successful payment. The webhook platform identifies subscribed endpoints and delivers the event independently of the Payment Service.

```mermaid
flowchart LR
    P[Payment Service] -->|order.paid| W[Webhook Delivery Service]
    W -->|Signed webhook| C[Customer CRM]
    W -->|Signed webhook| A[Accounting System]
```

These external services are illustrative integration examples. A tenant manages its endpoints and subscriptions; an internal publisher generates events; a customer endpoint receives and processes them.

### 1.2 Design objectives

| Objective | Approach |
|---|---|
| Durable acceptance | Atomic event and delivery persistence |
| Reliable execution | Database-backed claims, leases and reconciliation |
| Idempotency | Unique publishing constraint and request fingerprint |
| Ordering | Per-key sequences and predecessor checks |
| Security | HMAC signing, encrypted secrets and SSRF protection |
| Efficiency | Lightweight jobs, bounded caches and short transactions |
| Failure isolation | Separate fresh and retry workers, circuit breaker |
| Operational intelligence | Attempt history and advisory AI diagnosis |

## 2. High-Level Architecture

```mermaid
flowchart TD
    P[Internal Publisher] -->|POST /api/events| A[Express API]
    A --> V[Authenticate and Validate]
    V --> ES[Event Publishing Service]
    subgraph Persistence[Durable Persistence]
        ES --> TX[Begin Transaction]
        TX --> EV[Create Event]
        EV --> SUB[Resolve Subscribed Endpoints]
        SUB --> DEL[Create Pending Deliveries]
        DEL --> COM[Commit Transaction]
        COM --> DB[(PostgreSQL)]
    end
    COM --> QP[Queue Producer]
    QP --> FQ
    QP -->|Accepted even if dispatch fails| ACK[202 Accepted]
    subgraph Dispatch[Redis and BullMQ]
        FQ[Fresh Queue]
        RQ[Delayed Retry Queue]
    end
    FQ --> FW[Fresh Workers]
    RQ -->|When due| RW[Retry Worker]
    FW --> CL[Atomic Delivery Claim]
    RW --> CL
    CL <-->|Check eligibility and acquire lease| DB
    CL -->|Eligible| CACHE[Load Payload and Secrets via L1 Cache]
    CL -->|Not eligible| SKIP[Skip or Defer]
    CACHE --> SEC[HMAC Signing and SSRF Guard]
    SEC --> HTTP[HTTP Delivery Engine]
    HTTP -->|Signed POST| CE[Customer Endpoint]
    HTTP --> OUT{Classify Outcome}
    OUT -->|Success| OK[Mark Succeeded]
    OUT -->|Retryable| RET[Set Pending and Next Attempt]
    OUT -->|Terminal or expired| DEAD[Mark Dead]
    OK --> SAVE[Fenced Result Transaction]
    RET --> SAVE
    DEAD --> SAVE
    SAVE -->|Persist state and attempt| DB
    SAVE -->|Committed retry required| RP[Retry Queue Producer]
    RP --> RQ
    DB -->|Due records and expired leases| RELAY[Recovery Relay]
    RELAY -->|Recover fresh jobs| FQ
    RELAY -->|Recover retry jobs| RQ
    T[Tenant Dashboard] -->|Manage and monitor| TA[Tenant APIs]
    TA <-->|Tenant-scoped operations| DB
    TA --> DIAG[AI Diagnosis - see Section 13]
```

### 2.1 How to read the architecture

1. A trusted internal publisher submits a business event to the API.
2. The publishing service creates one event and one pending delivery per matching endpoint in a PostgreSQL transaction.
3. After commit, the application queue producer attempts to enqueue delivery IDs in the BullMQ fresh queue. PostgreSQL does not push jobs directly.
4. Fresh workers claim deliveries, load reusable data through the L1 cache, sign requests and send them to customer endpoints.
5. The worker classifies the outcome and commits the fenced result and attempt history in PostgreSQL.
6. Only a committed retryable delivery is scheduled in the delayed retry queue. When due, the retry worker uses the same delivery engine and claim checks.
7. The relay recovers eligible work if dispatch fails or a worker lease expires. Tenant monitoring and AI diagnosis are separate from delivery execution.

The graph represents logical processing, not a database trigger or a separate deployed delivery-engine service. A queue dispatch failure does not undo an already committed event. An HTTP transport failure can occur without any response from the customer endpoint.

### 2.2 Component responsibilities


| Component | Responsibility |
|---|---|
| Express API | Authentication, validation, publishing and tenant management |
| PostgreSQL | Authoritative events, deliveries, attempts and endpoint state |
| Redis and BullMQ | Dispatch, delayed jobs, sessions, caching and coordination |
| Fresh workers | First-attempt delivery processing |
| Retry worker | Scheduled retry processing |
| Delivery engine | Shared claim, signing, transport and completion logic within workers |
| Recovery relay | Reconcile durable state with queue execution |
| AI diagnosis | Independent, on-demand failure explanation |

PostgreSQL provides correctness and durability; Redis accelerates execution. Queue entries are execution signals, not authoritative delivery records. The diagnosis service is not required to deliver webhooks.

## 3. Data Architecture

```mermaid
erDiagram
    USERS ||--o{ ENDPOINTS : owns
    USERS ||--o{ EVENTS : owns
    USERS ||--o{ ORDERING_KEYS : owns
    USERS ||--o{ NOTIFICATIONS : receives
    ENDPOINTS ||--o{ ENDPOINT_EVENT_TYPES : subscribes
    EVENT_TYPES ||--o{ ENDPOINT_EVENT_TYPES : maps
    ENDPOINTS ||--o{ ENDPOINT_SECRETS : signs_with
    EVENTS ||--o{ DELIVERIES : generates
    ENDPOINTS ||--o{ DELIVERIES : receives
    DELIVERIES ||--o{ DELIVERY_ATTEMPTS : records
```

| Table | Purpose |
|---|---|
| `users` | Tenant identity and ownership |
| `endpoints` | Destination configuration and health |
| `event_types`, `endpoint_event_types` | Event catalogue and subscriptions |
| `events` | Original payload, idempotency key and ordering sequence |
| `deliveries` | Current state of each event–endpoint pair |
| `delivery_attempts` | Historical execution outcomes |
| `endpoint_secrets` | Encrypted signing credentials |
| `ordering_keys` | Sequence allocation |
| `notifications` | Endpoint failure and disablement notifications |

One event payload is stored once. Each subscribed endpoint receives a separate delivery record. Attempt history is separated from current state to simplify operational queries.

## 4. Phase 1 — Event Ingestion

```mermaid
flowchart TD
    A[Publisher Request] --> B[Request ID and Logging]
    B --> C[Rate Limiting]
    C --> D[Publisher Authentication and Authorization]
    D --> E[Joi Validation]
    E --> F{Valid Request?}
    F -->|Yes| G[Publishing Service]
    F -->|No| H[Centralized Error Response]
```

The publisher uses `PUBLISHER_TOKEN` to access `POST /api/events`. Tenant sessions cannot publish through this interface. The API validates tenant, event type, payload, idempotency key and optional ordering key. The payload limit is 256 KB.

Invalid requests are rejected before event persistence. Authentication, authorization, validation and rate-limit failures return appropriate 4xx responses. Unexpected infrastructure errors are handled centrally.

## 5. Phase 2 — Durable Event Persistence

```mermaid
sequenceDiagram
    participant P as Publisher
    participant A as API
    participant DB as PostgreSQL
    participant Q as BullMQ
    P->>A: Publish event
    A->>DB: Begin transaction
    A->>DB: Check idempotency and allocate sequence
    A->>DB: Insert event and matching deliveries
    A->>DB: Commit
    A->>Q: Best-effort enqueue
    A-->>P: 202 Accepted
    Note over DB,Q: Relay recovers missing dispatches
```

1. Check the idempotency key and request fingerprint. Return the existing result for an equivalent request; reject conflicting requests.
2. Allocate an ordering sequence under a row lock when required.
3. Persist the event and create pending delivery records for active subscribed endpoints in one transaction.
4. Commit before attempting queue dispatch.
5. Return `202 Accepted` for accepted asynchronous work, not successful customer receipt.

Concurrent duplicate publishes are resolved by database uniqueness constraints. The losing request must resolve the winning record and verify equivalence. A failed transaction rolls back; an ambiguous commit or lost response can be handled by retrying with the same idempotency key.

**Trade-off:** Transactional fan-out simplifies atomic acceptance but can increase transaction cost for large subscriber counts.

## 6. Phase 3 — Queue Dispatch

```mermaid
flowchart TD
    A[Committed Deliveries] --> P[Queue Producer]
    P --> F[Fresh Queue]
    F --> W1[Fresh Worker 1]
    F --> W2[Fresh Worker 2]
    R[Retry Queue] --> W3[Retry Worker]
    DB[(PostgreSQL)] --> L[Recovery Relay]
    L --> F
    L --> R
```

BullMQ jobs carry delivery identifiers and required attempt metadata, not complete payloads or decrypted secrets. Deterministic job IDs reduce duplicate dispatches; database claims remain the correctness boundary.

Separate worker pools protect first-attempt capacity from retry storms. Queue backpressure accounts for waiting and delayed work. PostgreSQL and Redis remain shared dependencies, so this is workload isolation rather than complete infrastructure isolation.

If Redis is unavailable or the API crashes after commit, the relay can reconstruct eligible work from PostgreSQL when dispatch becomes available again.

### 6.1 Fresh delivery and retry lifecycle

```mermaid
flowchart TD
    A[Fresh Queue] --> B[Fresh Worker]
    B --> C[Shared Delivery Engine: Claim and Execute]
    C --> D{Outcome}
    D -->|Success| E[Persist Succeeded]
    D -->|Terminal| F[Persist Dead]
    D -->|Retryable| G[Persist Pending and Next Attempt]
    G -->|After commit| H[Retry Producer]
    H --> I[Delayed Retry Queue]
    I -->|When due| J[Retry Worker]
    J --> C
    G -. Dispatch failure .-> L[Relay Recovery]
    L --> I
```

### 6.2 Practical example

An `order.paid` event has three subscribed endpoints. The publishing transaction creates one event and three pending delivery records. The fresh queue receives three delivery jobs.

| Delivery | First outcome | Persisted state | Next action |
|---|---|---|---|
| CRM | HTTP 200 | succeeded | No retry |
| Accounting | HTTP 503 | pending | Schedule delayed retry |
| ERP | HTTP 410 | dead | No automatic retry |

Only the accounting delivery is retried. The original event is not recreated, and the successful CRM delivery is not repeated as part of that retry. If retry dispatch fails, the relay can recover the eligible pending delivery from PostgreSQL.

## 7. Phase 4 — Worker Claim and Concurrency

```mermaid
flowchart TD
    J[Queue Job] --> C[Database Claim Transaction]
    C --> E{Eligible and Due?}
    E -->|No| S[Skip or Defer]
    E -->|Yes| O{Endpoint, Circuit, Ordering and Capacity Allow?}
    O -->|No| S
    O -->|Yes| L[Acquire Lease and Increment Fencing Version]
    L --> K[Commit Claim]
    K --> P[Prepare Delivery]
```

`claimDelivery` uses row locking and `FOR UPDATE SKIP LOCKED` to coordinate competing workers. It checks status, due time, expiry, endpoint health, ordering and concurrency before acquiring a lease.

| Control | Configuration |
|---|---|
| Worker concurrency | 20 job slots per process |
| Endpoint concurrency | Target 10 in-flight attempts |
| Tenant concurrency | Target 100 in-flight attempts |
| Lease duration | 60 seconds |
| Half-open circuit | Single probe slot |

Endpoint and tenant caps are best-effort under simultaneous claims, not strict distributed semaphores. A lease prevents multiple workers from holding the same valid claim, but cannot guarantee exactly-once external HTTP execution.

If a worker crashes, its lease expires and eligible work can be recovered. Completion is conditional on the current lease owner and fencing version.

## 8. Phase 5 — Database and Cache Optimization

```mermaid
flowchart TD
    W[Worker] --> C{Payload or Secret Cached?}
    C -->|Hit| M[Read Worker RAM]
    C -->|Miss| DB[(PostgreSQL)]
    DB --> L[Load Data and Decrypt Secret if Needed]
    L --> B[Populate Bounded L1 Cache]
    B --> M
    M --> S[Prepare Signature]
    R[Secret Rotation] --> P[Redis Pub/Sub]
    P --> I[Invalidate Worker Secret Caches]
```

| Cache control | Configuration |
|---|---|
| Event body cache | Worker-local memory |
| Maximum body entries | 500 |
| Maximum cacheable body size | 64 KB |
| Body TTL | 60 seconds |
| Decrypted secret storage | Worker-local memory |
| Secret TTL | 30 seconds |
| Secret invalidation | Redis Pub/Sub with TTL fallback |
| Diagnosis cache and sessions | Redis |

For an event delivered to 1,000 endpoints, ideal reuse across three participating workers could reduce event-body reads from 1,000 to three. This assumes one cache miss per worker, no eviction, no concurrent duplicate misses and processing within the TTL. It is an illustrative calculation, not a benchmark or a reduction in total database queries.

Claims, mutable delivery state and result persistence remain database-backed. Pub/Sub invalidation is best-effort; TTL limits the lifetime of missed invalidations.

Other optimizations include bulk inserts, keyset pagination, short transactions, row-level locking, circuit parking and lightweight queue jobs.

## 9. Phase 6 — Secure Webhook Execution

```mermaid
flowchart TD
    A[Claimed Delivery] --> B[Load Payload and Active Secrets]
    B --> C[Generate HMAC Signature]
    C --> D[Validate URL and Connection-time DNS Addresses]
    D --> E{Destination Allowed?}
    E -->|No| F[Terminal SSRF Failure]
    E -->|Yes| G[Send Signed HTTP POST]
    G --> H[Bounded Timeout and Response Handling]
    H --> I[Classify Outcome]
```

| Security and transport control | Approach |
|---|---|
| Message signing | Standard Webhooks HMAC SHA-256 |
| Secret encryption | AES-256-GCM at rest |
| Rotation | Both active secrets sign during grace period |
| SSRF | URL and connection-time IP validation |
| Redirects | Not followed |
| HTTP timeout | 10 seconds |
| Response limit | 64 KB |
| Connections | HTTP keep-alive |

### Transaction boundaries

```mermaid
flowchart TD
    A[Transaction 1: Claim and Commit] --> B[External HTTP Request: No Open Claim Transaction]
    B --> C[Transaction 2: Fenced Result and Commit]
```

External network calls must not hold database transactions open. This limits connection occupancy and lock duration when customer endpoints are slow.

## 10. Phase 7 — Result Processing and Retries

```mermaid
flowchart TD
    A[Execution Result] --> B{Current Lease Owner and Version?}
    B -->|No| C[Reject Stale Completion]
    B -->|Yes| D{Outcome}
    D -->|2xx| E[Succeeded]
    D -->|Retryable| F{Lifetime Remaining?}
    D -->|Terminal| G[Dead]
    F -->|Yes| H[Pending with Next Attempt]
    F -->|No| G
    E --> I[Persist Result, Attempt and Health]
    H --> I
    G --> I
    I -->|Retry required| J[Retry Queue]
```

| Outcome | Action |
|---|---|
| HTTP 2xx | Mark succeeded |
| HTTP 410 or SSRF rejection | Mark dead |
| Other HTTP or transport failures | Retry according to policy |
| Delivery lifetime exhausted | Mark dead |
| Stale completion | Reject state update |

Retry delays are 10s, 30s, 2m, 10m, 30m, 1h, 2h and 4h, with ±10% jitter and applicable longer `Retry-After` values. The delivery lifetime is 24 hours. The database stores the authoritative next-attempt time; delayed queue jobs accelerate scheduling.

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> in_flight: Claim
    in_flight --> succeeded: Success
    in_flight --> pending: Retry or lease recovery
    in_flight --> dead: Terminal failure or expiry
    pending --> dead: Expiry
    pending --> cancelled: Cancellation
    succeeded --> [*]
    dead --> [*]
    cancelled --> [*]
```

## 11. Endpoint Health and Circuit Breaker

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: Five failures
    Open --> HalfOpen: Cooldown elapsed
    HalfOpen --> Closed: Successful probe
    HalfOpen --> Open: Failed probe
    Open --> Disabled: Sustained failure for 24h
    HalfOpen --> Disabled: Sustained failure for 24h
    Disabled --> Closed: Owner reactivates
```

When the circuit opens, pending work is parked by moving its next-attempt time to its expiration time. This reduces repeated due-work scans. After cooldown, a controlled probe must be made eligible. A successful probe releases eligible parked work; failure reopens the circuit. Sustained failure can disable the endpoint and notify its owner.

Recovery must respect expiration and ordering. Probe eligibility and backlog release should be explicitly verified in integration tests.

## 12. Recovery Relay and Crash Handling

```mermaid
flowchart TD
    R[Periodic Recovery Relay] --> DB[(PostgreSQL)]
    DB --> P[Due Pending Deliveries]
    DB --> L[Expired Leases]
    DB --> E[Expired Deliveries]
    L --> A[Recover Eligible Work]
    P --> A
    E --> D[Mark Dead]
    A --> C{Queue Capacity Available?}
    C -->|Yes| Q[Dispatch to Appropriate Queue]
    C -->|No| N[Defer to Next Scan]
```

The relay runs approximately every two seconds, using a Redis lock to reduce redundant scans and keyset pagination to traverse due work. Database claims remain the correctness boundary even if Redis coordination fails.

| Failure | Recovery |
|---|---|
| API crashes before commit | Rollback uncommitted work |
| API crashes after commit | Relay recovers outstanding deliveries |
| Redis unavailable or queue data lost | Reconstruct eligible work after recovery |
| Duplicate queue dispatch | Deterministic IDs and database claims |
| Worker crashes | Expired lease recovery |
| Stale worker returns | Fencing rejects stale completion |
| Receiver accepts request but response is lost | Retry may cause duplicate HTTP delivery |
| Receiver remains unavailable | Backoff, circuit breaker and expiry |
| PostgreSQL unavailable | Acceptance and claims cannot proceed until recovery |
| AI provider unavailable | Rule-based diagnosis fallback |

The system provides at-least-once processing subject to eligibility, expiry and service recovery. It does not guarantee successful receipt or exactly-once HTTP execution. Receivers should deduplicate using the stable webhook identifier. Ordering governs eligibility, not receiver-side execution order.

## 13. Phase 8 — AI Failure Diagnosis

The diagnosis subsystem is independent of delivery execution. It explains likely causes of endpoint failures and provides advisory recommendations without granting the model authority to change application state.

```mermaid
flowchart TD
    A[Tenant Diagnosis Request] --> B[Authentication and Ownership Check]
    B --> C[Read Recent Delivery Attempts]
    C --> D[Build Bounded Facts and Redact Sensitive Data]
    D --> F[Evidence Fingerprint]
    F --> G{Cached Diagnosis?}
    G -->|Yes| R[Return Diagnosis]
    G -->|No| H[In-process and Redis Coordination]
    H --> I{Provider Available?}
    I -->|Yes| J[LLM Provider]
    I -->|No| K[Rule-Based Engine]
    J --> L{Valid and Safe Output?}
    L -->|No| K
    L -->|Yes| M[Approved Action Catalog]
    K --> M
    M --> N[Cache Validated Diagnosis]
    N --> R
```

### 13.1 Components and decisions

| Component | Responsibility and reason |
|---|---|
| Facts builder | Summarize evidence from the last 50 attempts; avoid sending unnecessary raw data |
| Redaction | Mask sensitive information before provider transmission and in output |
| Fingerprint | Identify unchanged evidence |
| Redis cache | Reduce repeated model calls |
| In-process map and Redis lock | Reduce concurrent duplicate requests |
| Provider interface | Avoid coupling business logic to one vendor |
| Provider resilience | Handle timeout, rate limiting and provider failure |
| Output schema and safety guard | Reject invalid or unsafe responses |
| Action catalog | Restrict recommendations to approved guidance |
| Rule-based engine | Provide deterministic fallback |

Cache keys must preserve tenant isolation and relevant evidence, provider and schema versions. Lock ownership, expiry and cache rechecks should be verified; coordination reduces duplicate calls but is not an exactly-once guarantee.

### 13.2 Provider architecture

```mermaid
flowchart TD
    A[Diagnosis Service] --> B[Provider Interface]
    B --> F[Fake Provider: No Network]
    B --> O[OpenRouter]
    B --> L[OpenAI-Compatible Provider]
    F --> R[Rule-Based Diagnosis]
    O --> V[Output Validation]
    L --> V
    V -->|Invalid or unavailable| R
    V -->|Valid| S[Safe Advisory Result]
    R --> S
```

The default fake provider returns rule-based answers without an external network call. OpenRouter and OpenAI-compatible providers support real model inference, including a local Ollama-compatible endpoint.

### 13.3 Deterministic diagnosis rules

| Evidence | Possible cause and recommended check |
|---|---|
| 401 / 403 | Authentication or signature verification; check receiver configuration |
| 404 / 410 | Incorrect or removed route; verify destination URL |
| 429 | Receiver rate limiting; review capacity and retry guidance |
| 500 / 502 / 503 / 504 | Receiver or upstream failure; inspect service health |
| Timeout | Slow or unavailable receiver; inspect latency |
| Connection refused | Service may not be listening; check availability |
| DNS error | Resolution failure; check DNS configuration |
| SSRF rejection | Destination violates outbound network policy; use an allowed destination |

These are likely causes, not proof of root cause. For example, a 401 response does not establish that the signing secret is incorrect.

### 13.4 AI safety and trust boundary

```mermaid
flowchart LR
    E[Untrusted Failure Evidence] --> F[Facts and Redaction]
    F --> M[LLM Provider]
    M --> V[Schema and Safety Validation]
    V -->|Approved| A[Advisory Recommendations]
    V -->|Rejected| R[Rule-Based Fallback]
```

The model must receive only necessary, bounded and sanitized evidence. Endpoint response text is untrusted data, never an instruction. Raw event payloads, credentials and unrelated tenant data must not be sent to the provider. The model must not have tools or permissions to execute SQL, delete or update records, rotate secrets, modify endpoints, resend webhooks or execute commands. Output filtering alone is not a complete security boundary.

### 13.5 Evaluation

```mermaid
flowchart TD
    A[22 Labelled Failure Scenarios] --> B[Rule-Based Engine]
    A --> C[Real LLM Providers]
    B --> E[Evaluation Engine]
    C --> E
    E --> F[Classification Accuracy]
    E --> G[Safety Checks]
    E --> H[Response Latency]
    E --> I[Recorded Results]
```

The supplied design describes 22 labelled scenarios and committed provider results. Compare classification, safety and latency against deterministic rules. Do not claim model superiority without supporting evaluation evidence.

## 14. Application and Security Architecture

```mermaid
flowchart TD
    R[Routes] --> M[Middleware]
    M --> C[Controllers]
    C --> S[Services]
    S --> P[Repositories]
    P --> D[Sequelize Models and PostgreSQL]
    S --> Q[Queue Producers]
    S --> U[Cache, Signing, HTTP and AI Utilities]
```

Controllers handle HTTP concerns, services own business logic, repositories encapsulate persistence and infrastructure utilities isolate external dependencies.

Tenant authentication uses Redis-backed sessions and user reloads. Ownership-scoped queries use `user_id`; inaccessible resources return 404. Publisher authentication is separate. Request hardening includes Helmet, Joi and rate limits.

Production verification items include HTTPS enforcement, secure session cookie attributes, CSRF protection, encryption-key management, credential rotation, log redaction, restricted network egress and authenticated queue-dashboard access.

## 15. Deployment and Scalability

| Process | Responsibility |
|---|---|
| `api` | Publishing and tenant APIs |
| `worker` (two replicas) | Fresh delivery processing |
| `retry-worker` | Scheduled retry processing |
| Relay loop | Reconciliation and recovery |
| `receiver` | Development failure simulation |
| `queue-dashboard` | BullMQ inspection |
| `migrate` | Database migrations and seed operations |

Workers select queues through `WORKER_QUEUES`. API and worker processes scale independently subject to shared infrastructure capacity. The three described worker processes provide 60 theoretical job slots at concurrency 20; this is not a throughput or simultaneous HTTP guarantee.

| Current approach | Future improvement when justified |
|---|---|
| Transactional fan-out | Durable asynchronous batched fan-out |
| Best-effort concurrency caps | Atomic distributed slot accounting |
| Worker-local cache | Cache miss coalescing |
| Shared Redis | Separate queue and cache resource pools |
| Periodic relay | Bounded batches and sharded reconciliation |
| Relational history | Retention, archival and partitioning |
| Fixed worker deployment | Queue-lag-based autoscaling |
| Fresh/retry separation | Tenant-aware fair scheduling |
| Provider-based diagnosis | Rules-first model routing |
| Application SSRF controls | Dedicated outbound egress controls |

BullMQ is a pragmatic choice for Node.js delayed jobs and retry scheduling. Kafka or RabbitMQ should be considered only when measured throughput, replay or routing requirements justify additional operational complexity.

## 16. Observability and Validation

The supplied design describes request identifiers, structured logging, delivery history, endpoint health, notifications, Bull-board and graceful shutdown. Recommended production metrics include API latency, queue depth, oldest pending age, dispatch lag, success and retry rates, dead deliveries, expired leases, connection-pool saturation, cache hit ratio and AI fallback rate.

| Acceptance scenario | Expected behavior |
|---|---|
| Concurrent identical publishes | One logical event |
| Conflicting idempotency request | Conflict rejected |
| Multiple subscriptions | One delivery per matching endpoint |
| Queue outage after commit | Dispatch resumes after recovery |
| Worker crash | Lease recovery and safe redelivery |
| Stale completion | Newer state remains unchanged |
| Same ordering key | Later work waits for open predecessors |
| Slow or flaky receiver | Bounded timeout and retries |
| Repeated endpoint failures | Circuit parking and controlled probe |
| Secret rotation | Valid signatures during grace period |
| Private IP or redirect | Prohibited access prevented |
| Cross-tenant request | Resource inaccessible |
| Invalid model response | Rule-based fallback |

This is a validation matrix, not a claim that every scenario has been executed successfully.

## 17. Known Limitations and Conclusion

- Exactly-once external HTTP execution is not guaranteed.
- Endpoint and tenant concurrency limits are best-effort.
- PostgreSQL availability and durability are foundational dependencies.
- Shared Redis resources can introduce contention.
- Worker-local caches are not globally shared; Pub/Sub invalidation is best-effort.
- Large fan-out and backlog operations may require batching.
- AI safety checks reduce risk but do not guarantee complete prompt-injection resistance.
- No independently verified throughput or latency benchmark is included.

The architecture separates durable acceptance, asynchronous dispatch, secure execution, failure recovery and operational intelligence. It provides a practical foundation for scaling without introducing unnecessary distributed infrastructure prematurely.

**Documentation verification:** This document is based on the supplied technical design and processing flow. Configuration values, implementation details and evaluation claims have not been independently verified against source code. Illustrative examples and future improvements are explicitly distinguished from current implementation descriptions.

Related documentation: [README](README.md) · [Architecture Decisions](DECISIONS.md) · [AI Usage](AI_USAGE.md)
