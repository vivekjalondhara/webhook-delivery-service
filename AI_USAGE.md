# AI Usage and Engineering Ownership

Webhook Delivery Service — Backend Developer Assignment

## 1. Tools and development approach

I used Claude Code for architecture discussions, implementation, test generation, debugging, code review support and documentation. Ponytail helped keep changes focused; Superpowers supported brainstorming, planning, test-driven development and verification. A code review graph skill helped focus codebase context. No token or time savings were measured.

I retained responsibility for architecture, business rules, security, correctness and acceptance of generated code. I established the routes → controllers → services → repositories structure, Joi validation, centralized error handling, structured logging, `generalResponse`, explicit TypeScript types, migration conventions and authentication through `req.tokenData`.

My review workflow was to define requirements, review the implementation plan, inspect generated changes, reproduce risky behavior, correct defects and run relevant checks before accepting the result.

## 2. AI mistakes identified and corrected

The following six cases are based on my recorded development experience.

### Case 1: SSRF protection blocked every IPv4 address

To block IPv4-mapped IPv6 addresses (`::ffff:127.0.0.1`), AI added `::ffff:0:0/96` to Node's `BlockList`. Node already maps IPv4 addresses into that range during checks, so the additional rule matched every IPv4 address, including public endpoints.

I reproduced the behavior with public IPv4 URLs, removed the incorrect rule and added regression coverage for IPv4-mapped, 6to4 and Teredo representations of loopback addresses.

**Impact:** Restored access to legitimate public IPv4 destinations while retaining regression coverage for restricted address representations.

**Evidence:** `tests/unit/url-guard.test.ts`.

### Case 2: Bulk re-send counted rows that were not inserted

AI used Sequelize `bulkCreate` with `ignoreDuplicates: true` and assumed `returning: true` represented only newly inserted rows. With client-generated IDs and PostgreSQL `ON CONFLICT DO NOTHING`, skipped rows could still appear in the returned collection.

This could report too many queued deliveries and enqueue IDs that were not inserted. I reproduced the race against real PostgreSQL and changed the implementation to read successfully inserted IDs back within the same transaction.

**Impact:** Prevented inflated re-send counts and dispatch of nonexistent delivery IDs.

**Evidence:** `tests/db/worker.db.test.ts`.

### Case 3: Timeout detection misclassified model failures

AI used `error instanceof Error && error.name === 'TimeoutError'` for model timeouts. `AbortSignal.timeout` can reject with a `DOMException`, which is not an `Error` instance in every runtime.

I added timeout coverage, changed detection to inspect the error name directly, and verified that timeouts use the deterministic fallback path.

**Impact:** Improved timeout classification and deterministic fallback behavior.

**Evidence:** `tests/unit/diagnosis.test.ts`.

### Case 4: Retained failed jobs blocked queue recovery

AI configured BullMQ to retain failed jobs for debugging. BullMQ ignores a new job while the same job ID still exists. A failed job could therefore prevent the relay from re-adding a pending delivery with the same ID.

I reproduced this against real Redis and changed completed and failed queue jobs to be removed after processing. Delivery history remains durable in PostgreSQL, so queue cleanup does not remove business history.

**Impact:** Restored queue recovery and reduced retained Redis job history.

**Evidence:** Real Redis reproduction; no specific regression test or commit reference is recorded here.

### Case 5: Migration structure and missing types

AI initially grouped unrelated table changes in one migration and omitted required TypeScript definitions. I reviewed the migrations and models, separated schema responsibilities, added explicit types and rechecked database/application consistency.

**Impact:** Improved migration maintainability and database/application type consistency.

**Evidence:** Migration and model review; no specific changed-file or commit reference is recorded here.

### Case 6: Queue namespace and delayed-job accounting gaps

During queue hardening, the initial implementation added environment prefixes to delivery queues but missed the internal load-test queue. It also counted only waiting jobs, not delayed retry jobs.

I added failing tests, applied the prefix consistently to all queues and included delayed jobs in relay backpressure accounting.

**Impact:** Improved environment isolation and backlog accounting for delayed retries.

**Evidence:** `tests/unit/queue.test.ts` and `tests/unit/worker-manager.test.ts`.

## 3. High-level architecture review scenarios

These scenarios describe important risks and the selected architectural safeguards. They are not additional confirmed historical AI mistakes. A scenario should be recorded as an actual correction only when the original defect, fix and verification evidence are available.

### Scenario A: Lost delivery between database commit and queue dispatch

**Risk:** An implementation that relies only on successful BullMQ insertion can lose accepted work if the API crashes after committing the event but before enqueueing its deliveries.

**Selected design:** Persist the event and its delivery records atomically in PostgreSQL. Dispatch delivery identifiers after commit. A recovery relay discovers eligible work and re-enqueues it using deterministic job IDs. PostgreSQL remains authoritative.

**Validation:** Interrupt dispatch after commit, restore queue availability and verify that every eligible delivery is recoverable without creating a second logical event. This is a proposed verification scenario, not a newly executed test.

### Scenario B: Outbound HTTP inside a database transaction

**Risk:** Holding a transaction open while waiting for a slow customer endpoint consumes database connections and may retain locks, reducing capacity for unrelated tenants.

**Selected design:** Claim the delivery in a short transaction, commit, perform the bounded HTTP request outside the transaction, then persist the outcome in a separate fenced transaction. Local caches reduce repeated payload and signing-configuration reads without replacing authoritative state checks.

**Validation:** Inspect transaction boundaries and measure connection utilization with slow receivers and concurrent workers. No performance improvement is claimed without measurements.

### Scenario C: Stale worker completion and distributed concurrency

**Risk:** A worker may finish after its lease expires and another worker has claimed the same delivery. An unconditional update can overwrite the newer owner's result. Per-process concurrency alone also cannot enforce tenant-wide isolation.

**Selected design:** Use atomic database claims, expiring leases and fencing through claim owner and lease version. Separate fresh and retry worker pools and apply best-effort endpoint and tenant admission limits. Strict distributed limits would require atomic slot accounting or equivalent coordination.

**Validation:** Simulate lease expiry, a second claim and late completion by the original worker; verify that the stale update is rejected. Test competing tenants across worker replicas. Fencing protects database state, not external HTTP side effects; receivers still need stable webhook IDs for deduplication.

### Scenario D: Publish idempotency under concurrent requests

**Risk:** A check-then-insert implementation can accept two events when concurrent publisher requests use the same idempotency key. A Redis-only key can also disappear independently of durable event state.

**Selected design:** Use a database uniqueness constraint scoped to the tenant and publish key, transactional fan-out and request-equivalence checks. Equivalent requests return the existing event; conflicting reuse should be rejected. Verify the exact conflict response against the API implementation.

**Validation:** Submit concurrent identical requests, then reuse the key with a different payload. Check that only one logical event and its intended delivery set exist.

### Scenario E: Retry storms and endpoint recovery

**Risk:** A failing endpoint can generate repeated HTTP requests, delayed jobs and database writes. A recovered endpoint can receive a sudden backlog burst that overwhelms it again.

**Selected design:** Separate fresh and retry worker pools, apply backoff with jitter, circuit-breaker cooldown and a limited recovery probe. Respect ordering gates and the original delivery deadline. Endpoint and tenant admission limits are best-effort, not strict fairness guarantees.

**Validation:** Simulate widespread receiver failures, then restore one endpoint. Observe fresh-job age, retry volume, probe behavior and expiry handling. These are proposed measurements, not benchmark results.

### Scenario F: Secret rotation with stale worker caches

**Risk:** A worker may continue using cached signing configuration after rotation, particularly if it misses a Redis Pub/Sub invalidation. A receiver that has already removed its old credential may reject the request.

**Selected design:** Use overlapping valid secrets during the rotation grace period, invalidate worker-local secret caches and bound stale entries with a short TTL. Immediate revocation requires stronger coordination than Pub/Sub alone; in-flight requests remain a limitation.

**Validation:** Warm caches across multiple workers, rotate a secret, simulate a missed invalidation and verify signature acceptance during the grace period and cache expiry afterward.

### Scenario G: Prompt injection and unsafe AI recommendations

**Risk:** A customer-controlled HTTP response may contain instructions to disclose credentials, ignore diagnosis rules or recommend destructive operations. Valid JSON alone does not make a model response safe.

**Selected design:** Scope evidence to the authenticated tenant, redact and bound excerpts, treat receiver text as untrusted, validate structured output and map approved action IDs to reviewed recommendations. Keep the model advisory-only and fall back to deterministic rules on invalid or unsafe output.

**Validation:** Use synthetic secret canaries, malicious response text, unsupported action IDs and provider timeouts. Check that no canary is exposed, no state mutation occurs and unsafe responses use the fallback. This does not establish complete prompt-injection resistance.

## 4. Runtime AI safety

Development AI and the runtime diagnosis model serve different purposes. Claude Code assisted development; the runtime model provides advisory endpoint-failure diagnosis using bounded, masked evidence. It must not receive signing secrets, event payloads, another tenant's data or tools for database mutations, shell execution or delivery actions. Output validation, approved remediation actions, caching and deterministic fallback reduce risk and cost. The default fake provider avoids paid keys. See [DESIGN.md](DESIGN.md) and [README.md](README.md) for the diagnosis architecture and evaluation evidence.

## 5. Testing and verification

The recorded local verification reported 31 test suites and 238 passing tests, successful TypeScript typecheck, ESLint and production build. A database test command could not run when the configured test database was unavailable. Earlier real PostgreSQL and Redis reproductions are described in the cases above; they do not establish that the final database suite passed.

The README has separately reported 246 unit/HTTP tests, 25 database tests and 16 end-to-end checks. Reconcile these figures against the latest test output before submission. No new test execution, independent code review or performance benchmark was performed for this document revision.

## 6. Lessons learned

AI-generated code can compile while making incorrect assumptions about ORM conflict behavior, network address handling, runtime errors and queue recovery. Reproducing defects against the relevant infrastructure and adding regression tests is more valuable than accepting plausible code. Architecture decisions must account for crash recovery, resource limits and security, not only the successful execution path. AI accelerated development, but engineering judgement and final acceptance remained my responsibility.
