// ** Core **
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// ** Common **
import { countWaitingJobs, enqueueDeliveries } from '@/queue';

// ** Database **
import { sequelize } from '@/db/sequelize';

// ** Models **
import { Delivery } from '@/db/models/delivery.model';
import { DeliveryAttempt } from '@/db/models/delivery-attempt.model';
import { Endpoint } from '@/db/models/endpoint.model';
import { EventType } from '@/db/models/event-type.model';
import { Event } from '@/db/models/event.model';
import { Notification } from '@/db/models/notification.model';
import { User } from '@/db/models/user.model';

// ** Repositories **
import { claimDelivery } from '@/db/repositories/delivery-worker.repository';

// ** Services **
import { deliverOnce } from '@/modules/deliveries/services/deliver.service';
import { runRelay } from '@/modules/deliveries/services/relay.service';
import { resendDeliveries, resendDelivery } from '@/modules/deliveries/services/resend.service';
import { createEndpoint, updateEndpoint } from '@/modules/endpoints/services';
import { listEvents } from '@/modules/events/services/history.service';
import { publishEvent } from '@/modules/events/services';

// ** Utils **
import { verifyWebhook } from '@/utils/webhook-signature';

// The queue is only a dispatcher: these tests call the worker and relay directly.
jest.mock('@/queue', () => ({
  ...jest.requireActual('@/queue'),
  enqueueDeliveries: jest.fn().mockResolvedValue(undefined),
  countWaitingJobs: jest.fn().mockResolvedValue({ 'webhook-deliveries': 0, 'webhook-retries': 0 }),
}));

// A receiver we control: replies with `nextStatus`, records what it got.
let server: Server;
let baseUrl: string;
let nextStatus = 200;
let delayMs = 0;
const received: { id: string; body: string; timestamp: string; signature: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({
        id: String(req.headers['webhook-id']),
        body,
        timestamp: String(req.headers['webhook-timestamp']),
        signature: String(req.headers['webhook-signature']),
      });
      setTimeout(() => res.writeHead(nextStatus).end('reply'), delayMs);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await sequelize.close();
});

let userId: string;
let endpointId: string;
let secret: string;

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, force: true });
  received.length = 0;
  nextStatus = 200;
  delayMs = 0;
  await EventType.bulkCreate([{ name: 'order.paid' }]);
  userId = (await User.create({ name: 'Shop', email: 'shop@example.com', password_hash: 'x' })).id;
  const created = await createEndpoint({ userId, input: { url: `${baseUrl}/hook`, event_types: ['order.paid'] } });
  endpointId = created.endpoint.id;
  secret = created.secret;
});

let keyCounter = 0;
const publish = async (payload: Record<string, unknown>, orderingKey?: string) => {
  keyCounter += 1;
  const input = {
    user_id: userId,
    event_type: 'order.paid',
    payload,
    ...(orderingKey ? { ordering_key: orderingKey } : {}),
  };
  const { event } = await publishEvent({ input, idempotencyKey: `key-${keyCounter}` });
  const delivery = await Delivery.findOne({ where: { event_id: event.id } });
  return delivery as Delivery;
};

const reload = (id: string) => Delivery.findByPk(id, { rejectOnEmpty: true });

describe('publishing (requirement 2)', () => {
  it('turns 10 identical publishes racing each other into one event and one delivery', async () => {
    const input = { user_id: userId, event_type: 'order.paid', payload: { order_id: 'o1' } };

    const results = await Promise.all(
      Array.from({ length: 10 }, () => publishEvent({ input, idempotencyKey: 'same-key' })),
    );

    expect(new Set(results.map((result) => result.event.id)).size).toBe(1);
    expect(results.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(await Delivery.count()).toBe(1);
  });
});

describe('sending (requirement 3)', () => {
  it('delivers a signed request the receiver can verify, and records the try', async () => {
    const delivery = await publish({ order_id: 'o1' });

    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w1' })).resolves.toBe('succeeded');

    expect(received).toHaveLength(1);
    const [request] = received;
    expect(request.id).toBe(delivery.id);
    expect(JSON.parse(request.body)).toMatchObject({ type: 'order.paid', data: { order_id: 'o1' } });
    const headers = { id: request.id, timestamp: request.timestamp, signature: request.signature };
    expect(verifyWebhook({ secrets: [secret], headers, body: request.body })).toBe('valid');
    expect(verifyWebhook({ secrets: [secret], headers, body: request.body.replace('o1', 'o2') })).toBe('bad_signature');

    expect(await reload(delivery.id)).toMatchObject({ status: 'succeeded', attempt_count: 1, locked_by: null });
    expect(await DeliveryAttempt.count({ where: { delivery_id: delivery.id, status_code: 200 } })).toBe(1);
  });

  it('on failure goes back to pending with a later next_attempt_at, then succeeds', async () => {
    const delivery = await publish({});
    nextStatus = 500;
    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w1' })).resolves.toBe('retry');

    const waiting = await reload(delivery.id);
    expect(waiting).toMatchObject({ status: 'pending', last_error_class: 'http_5xx' });
    expect(waiting.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w1' })).resolves.toBe('skipped'); // not due yet

    await waiting.update({ next_attempt_at: new Date() });
    nextStatus = 200;
    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w1' })).resolves.toBe('succeeded');
    expect(await DeliveryAttempt.count({ where: { delivery_id: delivery.id } })).toBe(2);
  });

  it('gives up when the next try would land after the 24-hour deadline', async () => {
    const delivery = await publish({});
    await delivery.update({ expires_at: new Date(Date.now() + 500) }); // 1s retry would be too late
    nextStatus = 503;

    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w1' })).resolves.toBe('dead');
    expect(await reload(delivery.id)).toMatchObject({ status: 'dead', last_error_class: 'http_5xx' });
  });
});

describe('concurrency (requirement 9)', () => {
  it('sends once when many workers get the same delivery at the same time', async () => {
    const delivery = await publish({});

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => deliverOnce({ deliveryId: delivery.id, workerId: `w${index}` })),
    );

    expect(results.filter((result) => result === 'succeeded')).toHaveLength(1);
    expect(received).toHaveLength(1);
    expect(await DeliveryAttempt.count()).toBe(1);
  });

  it('recovers a delivery whose worker crashed mid-send, and ignores that worker when it comes back', async () => {
    const delivery = await publish({});
    // Worker w1 claimed it and died: in_flight with a lease that has run out.
    await delivery.update({
      status: 'in_flight',
      locked_by: 'w1',
      locked_until: new Date(Date.now() - 1000),
      attempt_count: 1,
    });

    const relay = await runRelay();
    expect(relay.recovered).toBe(1);
    expect(await reload(delivery.id)).toMatchObject({ status: 'pending', locked_by: null });

    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w2' })).resolves.toBe('succeeded');
    expect((await reload(delivery.id)).attempt_count).toBe(2); // the lost try still counts
  });

  it('fencing: a worker that lost its lease mid-send cannot overwrite the new owner', async () => {
    const delivery = await publish({});
    delayMs = 300;
    const slow = deliverOnce({ deliveryId: delivery.id, workerId: 'slow-worker' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Meanwhile the lease was taken over by another worker.
    await Delivery.update({ locked_by: 'new-owner', lease_version: '999' }, { where: { id: delivery.id } });

    await expect(slow).resolves.toBe('lease_lost');
    expect(await reload(delivery.id)).toMatchObject({ status: 'in_flight', locked_by: 'new-owner' });
    expect(await DeliveryAttempt.count()).toBe(0);
  });

  it('marks pending deliveries past their deadline dead', async () => {
    const delivery = await publish({});
    await delivery.update({ expires_at: new Date(Date.now() - 1000) });

    expect((await runRelay()).expired).toBe(1);
    expect(await reload(delivery.id)).toMatchObject({ status: 'dead' });
  });
});

describe('relay', () => {
  it('hands a backlog larger than one page to the queue in one run, page after page, each delivery once', async () => {
    const backlog = await Promise.all(Array.from({ length: 5 }, (_, i) => publish({ n: i })));
    jest.mocked(enqueueDeliveries).mockClear();

    const result = await runRelay({ batchSize: 2 });

    expect(result).toMatchObject({ enqueued: 5, stoppedBy: 'drained' });
    const queued = jest.mocked(enqueueDeliveries).mock.calls.flatMap(([jobs]) => jobs.map((job) => job.deliveryId));
    expect(queued).toHaveLength(5); // pages 2 + 2 + 1, no row read twice
    expect(new Set(queued)).toEqual(new Set(backlog.map((delivery) => delivery.id)));
  });

  it('adds nothing while the queue already holds RELAY_MAX_QUEUED jobs (the workers are the limit)', async () => {
    await publish({ n: 1 });
    jest.mocked(enqueueDeliveries).mockClear();
    jest.mocked(countWaitingJobs).mockResolvedValueOnce({ 'webhook-deliveries': 5, 'webhook-retries': 5 });

    const result = await runRelay({ maxQueued: 5 });

    expect(result).toMatchObject({ enqueued: 0, stoppedBy: 'queue_full' });
    expect(enqueueDeliveries).not.toHaveBeenCalled();
  });
});

describe('event list paging (keyset)', () => {
  it('walks every event exactly once, newest first, even when several share a created_at', async () => {
    const published = [];
    for (let index = 0; index < 7; index += 1) published.push(await publish({ index }));
    // Same timestamp for some, so the order must fall back to id.
    const sameTime = new Date();
    await Event.update(
      { created_at: sameTime },
      { where: { id: published.slice(2, 5).map((delivery) => delivery.event_id) } },
    );

    const seen: string[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await listEvents({ userId, limit: 3, before });
      seen.push(...page.map((event) => event.id));
      if (page.length < 3) break;
      before = page[page.length - 1].id;
    }

    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(published.map((delivery) => delivery.event_id)));
    const rows = await Event.findAll({ where: { id: seen } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const keys = seen.map((id) => [byId.get(id)?.created_at.getTime() ?? 0, id] as const);
    const sorted = [...keys].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : -1));
    expect(keys).toEqual(sorted);
  });
});

describe('ordering (requirement 4)', () => {
  it('holds a later event of the same key until the earlier one is finished', async () => {
    const first = await publish({ step: 1 }, 'order-1');
    const second = await publish({ step: 2 }, 'order-1');
    const unrelated = await publish({ step: 'x' }, 'order-2');

    await expect(deliverOnce({ deliveryId: second.id, workerId: 'w1' })).resolves.toBe('skipped'); // first still open
    await expect(deliverOnce({ deliveryId: unrelated.id, workerId: 'w1' })).resolves.toBe('succeeded'); // other key: not held

    nextStatus = 500;
    await expect(deliverOnce({ deliveryId: first.id, workerId: 'w1' })).resolves.toBe('retry');
    await expect(deliverOnce({ deliveryId: second.id, workerId: 'w1' })).resolves.toBe('skipped'); // first retrying: still held
    const due = (await runRelay()).enqueued;
    expect(due).toBe(0); // first not due yet, second held

    await Delivery.update({ next_attempt_at: new Date() }, { where: { id: first.id } });
    nextStatus = 200;
    await expect(deliverOnce({ deliveryId: first.id, workerId: 'w1' })).resolves.toBe('succeeded');
    await expect(deliverOnce({ deliveryId: second.id, workerId: 'w1' })).resolves.toBe('succeeded');

    const steps = received.map((request) => JSON.parse(request.body).data.step);
    expect(steps.filter((step) => step !== 'x')).toEqual([1, 1, 2]); // 1 (failed), 1, then 2
  });

  it('lets the next event go once the earlier one is dead', async () => {
    const first = await publish({ step: 1 }, 'order-1');
    const second = await publish({ step: 2 }, 'order-1');
    await first.update({ status: 'dead' });

    await expect(deliverOnce({ deliveryId: second.id, workerId: 'w1' })).resolves.toBe('succeeded');
  });
});

describe('endpoint health (requirement 5)', () => {
  it('opens the circuit after repeated failures, notifies once, and stops sending', async () => {
    nextStatus = 500;
    const deliveries = [];
    for (let index = 0; index < 4; index += 1) deliveries.push(await publish({ index }));

    for (const delivery of deliveries.slice(0, 3)) await deliverOnce({ deliveryId: delivery.id, workerId: 'w1' });

    const endpoint = await Endpoint.findByPk(endpointId, { rejectOnEmpty: true });
    expect(endpoint.consecutive_failures).toBe(3);
    expect(endpoint.circuit_open_until).not.toBeNull();
    expect(await Notification.count({ where: { type: 'endpoint_failing' } })).toBe(1);

    // Circuit open: the 4th is not even tried.
    await expect(deliverOnce({ deliveryId: deliveries[3].id, workerId: 'w1' })).resolves.toBe('skipped');
    expect(received).toHaveLength(3);

    // Paused work leaves the due range: every other pending delivery waits until its deadline, except
    // the one whose failure opened the circuit, which keeps its retry time and is the next probe.
    for (const parked of [deliveries[0], deliveries[1], deliveries[3]]) {
      const row = await reload(parked.id);
      expect(row.next_attempt_at.getTime()).toBe(row.expires_at.getTime());
    }
    const probe = await reload(deliveries[2].id);
    expect(probe.next_attempt_at.getTime()).toBeLessThan(probe.expires_at.getTime());

    // Cooldown over: one probe; it succeeds, closes the circuit and makes the parked ones due again.
    await endpoint.update({ circuit_open_until: new Date(Date.now() - 1000) });
    await probe.update({ next_attempt_at: new Date() });
    nextStatus = 200;
    await expect(deliverOnce({ deliveryId: probe.id, workerId: 'w1' })).resolves.toBe('succeeded');
    expect(await Endpoint.findByPk(endpointId)).toMatchObject({ consecutive_failures: 0, circuit_open_until: null });
    expect((await reload(deliveries[3].id)).next_attempt_at.getTime()).toBeLessThanOrEqual(Date.now());
    await expect(deliverOnce({ deliveryId: deliveries[3].id, workerId: 'w1' })).resolves.toBe('succeeded');
  });

  it('disables an endpoint that keeps failing past the limit and tells the owner', async () => {
    nextStatus = 500;
    await Endpoint.update(
      { failing_since: new Date(Date.now() - 2 * 86_400_000), consecutive_failures: 1 },
      { where: { id: endpointId } },
    );
    const delivery = await publish({});

    await deliverOnce({ deliveryId: delivery.id, workerId: 'w1' });

    expect(await Endpoint.findByPk(endpointId)).toMatchObject({ status: 'disabled' });
    expect(await Notification.count({ where: { type: 'endpoint_disabled', user_id: userId } })).toBe(1);
    // Nothing more goes out to it.
    await Delivery.update({ next_attempt_at: new Date() }, { where: { id: delivery.id } });
    await expect(deliverOnce({ deliveryId: delivery.id, workerId: 'w1' })).resolves.toBe('skipped');
  });

  it('turning a disabled endpoint back on makes its parked deliveries due again', async () => {
    const waiting = await publish({});
    await Endpoint.update({ status: 'disabled' }, { where: { id: endpointId } });
    await waiting.update({ next_attempt_at: waiting.expires_at }); // parked

    await updateEndpoint({ userId, id: endpointId, input: { status: 'active' } });

    expect((await reload(waiting.id)).next_attempt_at.getTime()).toBeLessThanOrEqual(Date.now());
    await expect(deliverOnce({ deliveryId: waiting.id, workerId: 'w1' })).resolves.toBe('succeeded');
  });
});

describe('concurrency caps (requirement 5): ENDPOINT_MAX_IN_FLIGHT=2, TENANT_MAX_IN_FLIGHT=3 here', () => {
  // A try still running on a slow endpoint, as another worker would have left it.
  const markInFlight = (ids: string[]) =>
    Delivery.update(
      { status: 'in_flight', locked_by: 'slow-worker', locked_until: new Date(Date.now() + 60_000) },
      { where: { id: ids } },
    );

  const otherTenant = async (eventType = 'order.paid') => {
    const otherUserId = (await User.create({ name: 'Other', email: 'other@example.com', password_hash: 'x' })).id;
    await createEndpoint({ userId: otherUserId, input: { url: `${baseUrl}/other`, event_types: [eventType] } });
    return otherUserId;
  };

  const publishFor = async (params: { user: string; eventType?: string }) => {
    keyCounter += 1;
    const input = { user_id: params.user, event_type: params.eventType ?? 'order.paid', payload: {} };
    const { event } = await publishEvent({ input, idempotencyKey: `key-${keyCounter}` });
    return (await Delivery.findOne({ where: { event_id: event.id } })) as Delivery;
  };

  it('a slow endpoint holds at most ENDPOINT_MAX_IN_FLIGHT slots; the rest wait as pending, others go on', async () => {
    const otherUserId = await otherTenant();
    const slow = [await publish({ n: 1 }), await publish({ n: 2 })];
    const waiting = await publish({ n: 3 });
    const other = await publishFor({ user: otherUserId });
    await markInFlight(slow.map((delivery) => delivery.id));

    jest.mocked(enqueueDeliveries).mockClear();
    const queued = (await runRelay()).enqueued;
    expect(queued).toBe(1); // only the other tenant's delivery: the slow endpoint has no free slot
    expect(jest.mocked(enqueueDeliveries).mock.calls.flatMap(([jobs]) => jobs.map((job) => job.deliveryId))).toEqual([
      other.id,
    ]);

    await expect(deliverOnce({ deliveryId: waiting.id, workerId: 'w1' })).resolves.toBe('skipped');
    expect(await reload(waiting.id)).toMatchObject({ status: 'pending', attempt_count: 0 });
    await expect(deliverOnce({ deliveryId: other.id, workerId: 'w1' })).resolves.toBe('succeeded');

    // A slot frees up: the waiting one goes.
    await Delivery.update({ status: 'succeeded', locked_by: null, locked_until: null }, { where: { id: slow[0].id } });
    await expect(deliverOnce({ deliveryId: waiting.id, workerId: 'w1' })).resolves.toBe('succeeded');
  });

  it('one tenant holds at most TENANT_MAX_IN_FLIGHT slots across its endpoints', async () => {
    await EventType.create({ name: 'order.shipped' });
    await createEndpoint({ userId, input: { url: `${baseUrl}/second`, event_types: ['order.shipped'] } });
    const otherUserId = await otherTenant('order.shipped');
    const busy = [
      await publish({ n: 1 }),
      await publish({ n: 2 }),
      await publishFor({ user: userId, eventType: 'order.shipped' }),
    ];
    const waiting = await publishFor({ user: userId, eventType: 'order.shipped' }); // its endpoint has 1 of 2 slots used
    const other = await publishFor({ user: otherUserId, eventType: 'order.shipped' });
    await markInFlight(busy.map((delivery) => delivery.id));

    await expect(deliverOnce({ deliveryId: waiting.id, workerId: 'w1' })).resolves.toBe('skipped'); // tenant at 3
    await expect(deliverOnce({ deliveryId: other.id, workerId: 'w1' })).resolves.toBe('succeeded');
  });

  it('the relay queues no more than the free slots of an endpoint in one page', async () => {
    const backlog = await Promise.all(Array.from({ length: 5 }, (_, i) => publish({ n: i })));
    jest.mocked(enqueueDeliveries).mockClear();

    expect((await runRelay()).enqueued).toBe(2);
    const queued = jest.mocked(enqueueDeliveries).mock.calls.flatMap(([jobs]) => jobs.map((job) => job.deliveryId));
    expect(queued.every((id) => backlog.some((delivery) => delivery.id === id))).toBe(true);
  });
});

describe('re-send (requirement 7)', () => {
  const deadDelivery = async () => {
    const delivery = await publish({});
    await delivery.update({ status: 'dead', finished_at: new Date() });
    return delivery;
  };

  it('re-sends a dead delivery once, as a new delivery that goes out', async () => {
    const original = await deadDelivery();

    const { deliveryIds } = await resendDelivery({ userId: userId, deliveryId: original.id });
    await expect(resendDelivery({ userId: userId, deliveryId: original.id })).rejects.toMatchObject({ status: 409 });

    expect(await reload(deliveryIds[0])).toMatchObject({
      replayed_from: original.id,
      status: 'pending',
      ordering_key: null,
    });
    await expect(deliverOnce({ deliveryId: deliveryIds[0], workerId: 'w1' })).resolves.toBe('succeeded');
    await expect(resendDelivery({ userId: userId, deliveryId: original.id })).rejects.toMatchObject({ status: 409 }); // got through already
  });

  it('refuses another tenant, and anything not dead', async () => {
    const other = (await User.create({ name: 'Other', email: 'other@example.com', password_hash: 'x' })).id;
    const original = await deadDelivery();
    const pending = await publish({});

    await expect(resendDelivery({ userId: other, deliveryId: original.id })).rejects.toMatchObject({ status: 404 });
    await expect(resendDelivery({ userId: userId, deliveryId: pending.id })).rejects.toMatchObject({ status: 409 });
  });

  it('bulk: re-sends every dead delivery in the range once, even when run twice at the same moment', async () => {
    const from = new Date(Date.now() - 60_000);
    await deadDelivery();
    await deadDelivery();
    await publish({}); // pending: not re-sent

    const results = await Promise.all([
      resendDeliveries({ userId: userId, input: { endpoint_id: endpointId, from: from.toISOString() } }),
      resendDeliveries({ userId: userId, input: { endpoint_id: endpointId, from: from.toISOString() } }),
    ]);

    const total = results.reduce((sum, result) => sum + result.deliveryIds.length, 0);
    expect(total).toBe(2);
    expect(await Delivery.count({ where: { status: 'pending' } })).toBe(3); // 1 original + 2 re-sends
  });
});

describe('half-open circuit: one probe slot', () => {
  const limits = { perEndpoint: 10, perTenant: 100 };

  it('a claim that fails a later check leaves the probe slot free for one that can go', async () => {
    const first = await publish({ n: 1 }, 'order-7');
    const second = await publish({ n: 2 }, 'order-7');
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 60_000);
    // Cooldown over, no probe yet: the next claim may send exactly one try.
    await Endpoint.update(
      { circuit_open_until: new Date(now.getTime() - 1000), circuit_probe_until: null },
      { where: { id: endpointId } },
    );

    // The ordering gate stops the later event: no try, so no slot may be taken.
    expect(await claimDelivery({ id: second.id, workerId: 'w1', now, leaseUntil, limits })).toBeNull();
    expect((await Endpoint.findByPk(endpointId, { rejectOnEmpty: true })).circuit_probe_until).toBeNull();

    // The earlier event can go, and it takes the slot.
    expect(await claimDelivery({ id: first.id, workerId: 'w2', now, leaseUntil, limits })).not.toBeNull();
    expect((await Endpoint.findByPk(endpointId, { rejectOnEmpty: true })).circuit_probe_until).toEqual(leaseUntil);
  });
});
