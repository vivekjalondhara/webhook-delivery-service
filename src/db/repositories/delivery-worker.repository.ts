// ** Packages **
import { col, fn, Op, type Transaction } from "sequelize";

// ** Database **
import { sequelize } from "@/db/sequelize";

// ** Models **
import { Delivery } from "@/db/models/delivery.model";
import { Endpoint } from "@/db/models/endpoint.model";

// ** Types **
import type {
  DeliveryResultChanges,
  DeliveryStatus,
  DuePageCursor,
  InFlightLimits,
} from "@/db/types/delivery.types";
import type { Columns } from "@/db/types/model.types";

// Deliveries as the worker and relay move them: park and release on circuit changes, claim with a lease,
// write the result, recover dead leases, expire, and pick the next due page. No tenant filter here: these
// run for every tenant, never on a tenant's request.

// Still to be delivered: an earlier one in these states holds back a later one of the same ordering key.
const OPEN_STATUSES = ["pending", "in_flight"] satisfies DeliveryStatus[];

// Endpoint the worker may send to: active (paranoid: not deleted), and its circuit closed or its
// cooldown over (half-open; the one-probe rule is checked separately). The claim also reads its url:
// fresh from the row it just checked, never from a cache, so a changed URL is used at once.
const sendableEndpoint = (
  now: Date,
  attributes: Columns<Endpoint> = [
    "id",
    "circuit_open_until",
    "circuit_probe_until",
  ],
) => ({
  association: "endpoint",
  attributes,
  required: true,
  where: {
    status: "active",
    [Op.or]: [
      { circuit_open_until: null },
      { circuit_open_until: { [Op.lte]: now } },
    ],
  },
});

// Circuit opened (or the endpoint was disabled): its pending deliveries leave the due range until their
// deadline, so the relay's due query does not walk a large backlog of paused work on every tick (DESIGN
// Q1). Only rows not parked yet, so a re-opened circuit touches only what arrived since. exceptId: the
// delivery whose failed try opened it keeps its retry time and becomes the next probe.
export const parkPendingDeliveries = async (params: {
  endpointId: string;
  exceptId: string;
  transaction: Transaction;
}): Promise<number> => {
  const { endpointId, exceptId, transaction } = params;
  const [count] = await Delivery.update(
    { next_attempt_at: col("expires_at") },
    {
      where: {
        endpoint_id: endpointId,
        status: "pending",
        id: { [Op.ne]: exceptId },
        next_attempt_at: { [Op.lt]: col("expires_at") },
      },
      transaction,
    },
  );
  return count;
};

// Circuit closed or endpoint turned back on: parked (and waiting) deliveries are due again, oldest first.
// shortcut: one UPDATE for the whole backlog (seconds at ~1M rows); batch it if backlogs get bigger.
export const releaseParkedDeliveries = async (params: {
  endpointId: string;
  now: Date;
  transaction: Transaction;
}): Promise<number> => {
  const { endpointId, now, transaction } = params;
  const [count] = await Delivery.update(
    { next_attempt_at: col("created_at") },
    {
      where: {
        endpoint_id: endpointId,
        status: "pending",
        next_attempt_at: { [Op.gt]: now },
      },
      transaction,
    },
  );
  return count;
};

// ---- Worker -------------------------------------------------------------------------------------

// Takes one delivery for sending, in one transaction:
//   1. lock its row (FOR UPDATE SKIP LOCKED), only if still pending, due, not past its deadline, and its
//      endpoint active with the circuit closed or its cooldown over. Two workers given the same job:
//      the second skips the locked row, or finds it no longer pending once the first committed.
//   2. concurrency caps: fewer than limits.perEndpoint tries in flight to this endpoint (1 while its
//      circuit is half-open: one probe, not a flood) and fewer than limits.perTenant to this tenant.
//      A slow endpoint or one tenant's burst cannot take every worker slot; the delivery stays pending
//      and the relay queues it again once a slot is free.
//   3. ordering gate: no earlier delivery of the same endpoint and ordering key still open. A dead or
//      cancelled earlier one no longer blocks: one failure must not stop the key forever.
//   4. half-open circuit: reserve the endpoint's one probe slot (circuit_probe_until). Last of the checks on
//      purpose: returning null commits the transaction, so a slot reserved before a failed check would stay
//      taken until the lease ran out, with no try in flight, and hold the endpoint's recovery back.
//   5. mark it in_flight with a lease. attempt_count goes up here (the row is locked, so +1 is safe),
//      so a try that crashes mid-way still counts for the backoff.
// shortcut: workers claiming at the same instant can all pass step 2 (read committed), so a cap can be
// passed by a few (a few probes instead of one). A per-endpoint row lock would make it exact.
export const claimDelivery = async (params: {
  id: string;
  workerId: string;
  now: Date;
  leaseUntil: Date;
  limits: InFlightLimits;
}): Promise<Delivery | null> => {
  const { id, workerId, now, leaseUntil, limits } = params;
  return sequelize.transaction(async (transaction) => {
    const delivery = await Delivery.findOne({
      attributes: [
        "id",
        "event_id",
        "endpoint_id",
        "user_id",
        "ordering_key",
        "ordering_seq",
        "attempt_count",
        "expires_at",
        "lease_version",
      ] satisfies Columns<Delivery>,
      where: {
        id,
        status: "pending",
        next_attempt_at: { [Op.lte]: now },
        expires_at: { [Op.gt]: now },
      },
      include: [
        sendableEndpoint(now, [
          "id",
          "url",
          "circuit_open_until",
          "circuit_probe_until",
        ]),
      ],
      lock: { level: transaction.LOCK.UPDATE, of: Delivery },
      skipLocked: true,
      transaction,
    });
    if (!delivery?.endpoint) return null;
    const {
      endpoint_id: endpointId,
      ordering_key: orderingKey,
      ordering_seq: orderingSeq,
    } = delivery;

    const endpointLimit =
      delivery.endpoint.circuit_open_until !== null ? 1 : limits.perEndpoint;
    const endpointBusy = await Delivery.count({
      where: { endpoint_id: endpointId, status: "in_flight" },
      transaction,
    });
    if (endpointBusy >= endpointLimit) return null;
    const tenantBusy = await Delivery.count({
      where: { user_id: delivery.user_id, status: "in_flight" },
      transaction,
    });
    if (tenantBusy >= limits.perTenant) return null;

    if (orderingKey !== null && orderingSeq !== null) {
      const earlierOpen = await Delivery.count({
        where: {
          endpoint_id: endpointId,
          ordering_key: orderingKey,
          ordering_seq: { [Op.lt]: orderingSeq },
          status: OPEN_STATUSES,
        },
        transaction,
      });
      if (earlierOpen > 0) return null;
    }

    if (delivery.endpoint.circuit_open_until !== null) {
      const [reserved] = await Endpoint.update(
        { circuit_probe_until: leaseUntil },
        {
          where: {
            id: endpointId,
            circuit_open_until: { [Op.lte]: now },
            [Op.or]: [
              { circuit_probe_until: null },
              { circuit_probe_until: { [Op.lt]: now } },
            ],
          },
          transaction,
        },
      );
      if (reserved !== 1) return null;
    }

    const attemptCount = delivery.attempt_count + 1;
    const leaseVersion = String(BigInt(delivery.lease_version) + 1n); // BIGINT: no float rounding
    const changes = {
      status: "in_flight" as const,
      locked_by: workerId,
      locked_until: leaseUntil,
      attempt_count: attemptCount,
      lease_version: leaseVersion,
    };
    await delivery.update(changes, { transaction });
    return delivery;
  });
};

// Writes a try's result, only if this worker still holds the lease (fencing). A worker that was too slow
// and lost the lease gets false: another worker owns the delivery now, and its result wins.
export const completeTry = async (params: {
  id: string;
  workerId: string;
  leaseVersion: string;
  changes: DeliveryResultChanges;
  transaction: Transaction;
}): Promise<boolean> => {
  const { id, workerId, leaseVersion, changes, transaction } = params;
  const [count] = await Delivery.update(
    { ...changes, locked_by: null, locked_until: null },
    {
      where: {
        id,
        status: "in_flight",
        locked_by: workerId,
        lease_version: leaseVersion,
      },
      transaction,
    },
  );
  return count === 1;
};

// ---- Relay --------------------------------------------------------------------------------------

// A worker that crashed or hung leaves in_flight rows behind; when the lease runs out they go back
// to pending. This is why delivery is at-least-once: the crashed try may already have reached the receiver.
// shortcut: one UPDATE for every expired lease; batch it if a mass crash ever leaves a huge set.
export const recoverExpiredLeases = async (now: Date): Promise<number> => {
  const [count] = await Delivery.update(
    { status: "pending", locked_by: null, locked_until: null },
    { where: { status: "in_flight", locked_until: { [Op.lt]: now } } },
  );
  return count;
};

// Pending past the 24-hour deadline: give up. (A failed try past the deadline is marked dead by the worker.)
// shortcut: one UPDATE for the whole overdue set; batch it if a long outage leaves millions overdue.
export const expireOverdueDeliveries = async (now: Date): Promise<number> => {
  const [count] = await Delivery.update(
    { status: "dead", finished_at: now },
    { where: { status: "pending", expires_at: { [Op.lte]: now } } },
  );
  return count;
};

// Due deliveries of endpoints that can be sent to, oldest due first (uses the deliveries_due index).
// `after` = the last row of the previous page (keyset pagination on (next_attempt_at, id)), so the
// relay walks a large backlog page by page instead of rereading the first page. The probe and
// ordering rules are applied to the page by keepClaimable.
export const findDueDeliveries = (params: {
  now: Date;
  limit: number;
  after?: DuePageCursor;
}): Promise<Delivery[]> => {
  const { now, limit, after } = params;
  const afterCursor = after
    ? {
        [Op.or]: [
          { next_attempt_at: { [Op.gt]: after.nextAttemptAt } },
          { next_attempt_at: after.nextAttemptAt, id: { [Op.gt]: after.id } },
        ],
      }
    : {};
  return Delivery.findAll({
    attributes: [
      "id",
      "endpoint_id",
      "user_id",
      "ordering_key",
      "ordering_seq",
      "attempt_count",
      "next_attempt_at",
    ] satisfies Columns<Delivery>,
    where: {
      status: "pending",
      next_attempt_at: { [Op.lte]: now },
      expires_at: { [Op.gt]: now },
      ...afterCursor,
    },
    include: [sendableEndpoint(now)],
    order: [
      ["next_attempt_at", "ASC"],
      ["id", "ASC"],
    ],
    limit,
  });
};

// In-flight tries per value of `column` (endpoint_id or user_id), for the given values only.
const countInFlight = async (
  column: "endpoint_id" | "user_id",
  values: string[],
): Promise<Map<string, number>> => {
  if (!values.length) return new Map();
  const rows = await Delivery.findAll({
    attributes: [column, [fn("COUNT", col("id")), "busy"]],
    where: { [column]: [...new Set(values)], status: "in_flight" },
    group: [column],
  });
  return new Map(rows.map((row) => [row.get(column), Number(row.get("busy"))]));
};

// Of a page of due deliveries, the ones a worker would claim now (the same rules as claimDelivery),
// so the relay does not queue jobs that would only be skipped:
//   - ordering key: only the earliest still-open delivery of its endpoint and key
//   - caps: no more per endpoint (1 if half-open) and per tenant than the free slots, counting the
//     ones this page already takes
// Three queries for the whole page, whatever its size.
export const keepClaimable = async (
  deliveries: Delivery[],
  limits: InFlightLimits,
): Promise<Delivery[]> => {
  const ordered = deliveries.filter(
    (delivery) => delivery.ordering_key !== null,
  );
  const orderedEndpointIds = [
    ...new Set(ordered.map((delivery) => delivery.endpoint_id)),
  ];
  const orderingKeys = [
    ...new Set(ordered.map((delivery) => delivery.ordering_key as string)),
  ];
  // The earliest open sequence number per (endpoint, key): MIN ... GROUP BY through Sequelize's fn/col
  // helpers (identifiers quoted by Sequelize; no SQL text written here).
  const heads = ordered.length
    ? await Delivery.findAll({
        attributes: [
          "endpoint_id",
          "ordering_key",
          [fn("MIN", col("ordering_seq")), "min"],
        ],
        where: {
          endpoint_id: orderedEndpointIds,
          ordering_key: orderingKeys,
          status: OPEN_STATUSES,
        },
        group: ["endpoint_id", "ordering_key"],
      })
    : [];
  const firstSeq = new Map(
    heads.map((head) => [
      `${head.endpoint_id}:${head.ordering_key}`,
      String(head.get("min")),
    ]),
  );
  const inOrder = deliveries.filter((delivery) => {
    if (delivery.ordering_key === null) return true;
    return (
      firstSeq.get(`${delivery.endpoint_id}:${delivery.ordering_key}`) ===
      String(delivery.ordering_seq)
    );
  });

  const endpointBusy = await countInFlight(
    "endpoint_id",
    inOrder.map((delivery) => delivery.endpoint_id),
  );
  const tenantBusy = await countInFlight(
    "user_id",
    inOrder.map((delivery) => delivery.user_id),
  );
  return inOrder.filter((delivery) => {
    const endpointLimit = delivery.endpoint?.circuit_open_until
      ? 1
      : limits.perEndpoint;
    const onEndpoint = endpointBusy.get(delivery.endpoint_id) ?? 0;
    const onTenant = tenantBusy.get(delivery.user_id) ?? 0;
    if (onEndpoint >= endpointLimit || onTenant >= limits.perTenant)
      return false;
    endpointBusy.set(delivery.endpoint_id, onEndpoint + 1);
    tenantBusy.set(delivery.user_id, onTenant + 1);
    return true;
  });
};
