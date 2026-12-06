jest.mock('@/db/sequelize', () => ({ sequelize: { transaction: (work: (t: object) => unknown) => work({}) } }));
jest.mock('@/db/repositories/delivery.repository');
jest.mock('@/db/repositories/delivery-worker.repository');
jest.mock('@/db/repositories/delivery-attempt.repository');
jest.mock('@/db/repositories/endpoint.repository');
jest.mock('@/db/repositories/event.repository');
jest.mock('@/queue');
jest.mock('@/utils/webhook-sender');

import { enqueueDeliveries } from '@/queue';
import { createAttempt } from '@/db/repositories/delivery-attempt.repository';
import { claimDelivery, completeTry } from '@/db/repositories/delivery-worker.repository';
import { findSigningSecrets } from '@/db/repositories/endpoint.repository';
import { findEventForSending } from '@/db/repositories/event.repository';
import {
  deliverOnce,
  forgetAllSigningSecrets,
  forgetSigningSecrets,
} from '@/modules/deliveries/services/deliver.service';
import { encryptSecret, generateSecret } from '@/utils/secret';
import { sendWebhook } from '@/utils/webhook-sender';

const claim = jest.mocked(claimDelivery);
const complete = jest.mocked(completeTry);
const send = jest.mocked(sendWebhook);

const inOneDay = () => new Date(Date.now() + 86_400_000);
// What the claim returns: the delivery, and its endpoint's URL read fresh from the endpoint row.
const claimed = (attemptCount: number, expiresAt = inOneDay(), eventId = 'ev1') =>
  ({
    id: 'd1',
    event_id: eventId,
    endpoint_id: 'e1',
    attempt_count: attemptCount,
    lease_version: '1',
    expires_at: expiresAt,
    endpoint: { id: 'e1', url: 'https://shop.example/hook' },
  }) as never;

beforeEach(() => {
  jest.resetAllMocks();
  forgetAllSigningSecrets();
  jest
    .mocked(findEventForSending)
    .mockImplementation(
      async (id) =>
        ({ id, event_type: 'order.paid', payload: { a: 1 }, created_at: new Date('2026-12-04T00:00:00Z') }) as never,
    );
  jest
    .mocked(findSigningSecrets)
    .mockResolvedValue([{ secret_encrypted: encryptSecret(generateSecret()), expires_at: null }] as never);
  jest.mocked(enqueueDeliveries).mockResolvedValue();
  complete.mockResolvedValue(true);
});

const sent = (statusCode: number | null, errorClass: string | null, retryAfterMs?: number) =>
  send.mockResolvedValue({
    statusCode,
    errorClass,
    durationMs: 5,
    responseSnippet: null,
    retryAfterMs: retryAfterMs ?? null,
  } as never);

describe('deliverOnce', () => {
  it('does nothing when the claim fails (another worker, not due, ordering gate)', async () => {
    claim.mockResolvedValue(null);
    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('skipped');
    expect(send).not.toHaveBeenCalled();
  });

  it('signs and sends, then marks succeeded with an attempt row', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(200, null);

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('succeeded');

    const { headers, body } = send.mock.calls[0][0];
    expect(headers['webhook-id']).toBe('d1');
    expect(headers['webhook-signature']).toMatch(/^v1,/);
    expect(JSON.parse(body)).toEqual({
      event_id: 'ev1',
      type: 'order.paid',
      created_at: '2026-12-04T00:00:00.000Z',
      data: { a: 1 },
    });
    expect(complete.mock.calls[0][0].changes).toMatchObject({ status: 'succeeded', last_error_class: null });
    expect(complete.mock.calls[0][0].leaseVersion).toBe('1');
    expect(createAttempt).toHaveBeenCalledWith({
      values: expect.objectContaining({ attempt_no: 1, status_code: 200 }),
      transaction: {},
    });
    expect(enqueueDeliveries).not.toHaveBeenCalled();
  });

  it('on a 503 goes back to pending and schedules the next try', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(503, 'http_5xx');

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('retry');

    expect(complete.mock.calls[0][0].changes).toMatchObject({ status: 'pending', last_error_class: 'http_5xx' });
    expect(enqueueDeliveries).toHaveBeenCalledWith([expect.objectContaining({ deliveryId: 'd1', attemptCount: 1 })]);
  });

  it('honors Retry-After when it is longer than the configured backoff', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(429, 'http_4xx', 60_000);

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('retry');

    const nextAttemptAt = complete.mock.calls[0][0].changes.next_attempt_at as Date;
    expect(nextAttemptAt.getTime()).toBeGreaterThanOrEqual(Date.now() + 59_000);
  });

  it('is dead when the next try would fall after the deadline', async () => {
    claim.mockResolvedValue(claimed(1, new Date(Date.now() + 1000)));
    sent(null, 'timeout');

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('dead');
    expect(complete.mock.calls[0][0].changes).toMatchObject({ status: 'dead', last_error_class: 'timeout' });
  });

  it('is dead at once on 410 Gone', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(410, 'http_4xx');
    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('dead');
  });

  it('writes nothing more when the lease was lost', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(200, null);
    complete.mockResolvedValue(false);

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('lease_lost');
    expect(createAttempt).not.toHaveBeenCalled();
  });

  it('still records the result when scheduling the retry fails (relay covers it)', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(500, 'http_5xx');
    jest.mocked(enqueueDeliveries).mockRejectedValue(new Error('redis down'));

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('retry');
    expect(createAttempt).toHaveBeenCalled();
  });

  it('cancels the delivery when its event was deleted after the claim', async () => {
    claim.mockResolvedValue(claimed(1, inOneDay(), 'ev-deleted'));
    jest.mocked(findEventForSending).mockResolvedValue(null);

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).resolves.toBe('skipped');
    expect(send).not.toHaveBeenCalled();
    expect(complete.mock.calls[0][0].changes).toMatchObject({ status: 'cancelled' });
  });

  // Database down. The job fails (BullMQ logs it and drops it); the row is untouched in Postgres, so the
  // relay hands it out again once the database is back. Nothing is lost.
  it('database down before the claim: sends nothing and fails the job', async () => {
    claim.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).rejects.toThrow('ECONNREFUSED');
    expect(send).not.toHaveBeenCalled();
  });

  it('database down after sending: no retry is scheduled, the lease brings the delivery back', async () => {
    claim.mockResolvedValue(claimed(1));
    sent(200, null);
    complete.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

    // The receiver got it but we could not record that: the delivery stays in_flight until its lease
    // runs out, then goes out again (at-least-once; the receiver drops the duplicate by webhook-id).
    await expect(deliverOnce({ deliveryId: 'd1', workerId: 'w1' })).rejects.toThrow('ECONNREFUSED');
    expect(createAttempt).not.toHaveBeenCalled();
    expect(enqueueDeliveries).not.toHaveBeenCalled();
  });
});

describe('worker caches (L1)', () => {
  it('reads an event once for many deliveries of it (events never change)', async () => {
    sent(200, null);
    claim.mockResolvedValue(claimed(1, inOneDay(), 'ev-fanout'));
    for (let index = 0; index < 3; index += 1) await deliverOnce({ deliveryId: 'd1', workerId: 'w1' });

    expect(findEventForSending).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(3);
    expect(new Set(send.mock.calls.map(([request]) => request.body)).size).toBe(1);
  });

  it('reads signing secrets once, and again after a rotation drops them', async () => {
    sent(200, null);
    claim.mockResolvedValue(claimed(1));
    await deliverOnce({ deliveryId: 'd1', workerId: 'w1' });
    await deliverOnce({ deliveryId: 'd1', workerId: 'w1' });
    expect(findSigningSecrets).toHaveBeenCalledTimes(1);

    forgetSigningSecrets('e1'); // what the rotation message does
    await deliverOnce({ deliveryId: 'd1', workerId: 'w1' });
    expect(findSigningSecrets).toHaveBeenCalledTimes(2);
  });

  it('never keeps a secret set past the end of its grace period', async () => {
    sent(200, null);
    claim.mockResolvedValue(claimed(1));
    const retiring = { secret_encrypted: encryptSecret(generateSecret()), expires_at: new Date(Date.now() - 1) };
    jest.mocked(findSigningSecrets).mockResolvedValue([retiring] as never);

    await deliverOnce({ deliveryId: 'd1', workerId: 'w1' });
    await deliverOnce({ deliveryId: 'd1', workerId: 'w1' });
    expect(findSigningSecrets).toHaveBeenCalledTimes(2); // expired already: not cached
  });
});
