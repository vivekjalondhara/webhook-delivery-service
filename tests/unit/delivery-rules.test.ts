import { createHmac } from 'node:crypto';

import { retryDelayMs } from '@/utils/backoff';
import { classifyStatus, decideOutcome } from '@/utils/delivery-outcome';
import { parseDuration, parseDurationList } from '@/utils/duration';
import { signWebhook } from '@/utils/webhook-signature';

describe('webhook signature (Standard Webhooks)', () => {
  const secret = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
  const expected = (key: string) =>
    `v1,${createHmac('sha256', Buffer.from(key.slice(6), 'base64'))
      .update('msg_1.1700000000.{"a":1}')
      .digest('base64')}`;

  it('signs id.timestamp.body with the decoded secret', () => {
    expect(signWebhook({ secrets: [secret], webhookId: 'msg_1', timestamp: 1700000000, body: '{"a":1}' })).toBe(
      expected(secret),
    );
  });

  it('signs with every secret during a rotation, space separated', () => {
    const next = `whsec_${Buffer.alloc(32, 9).toString('base64')}`;
    expect(signWebhook({ secrets: [secret, next], webhookId: 'msg_1', timestamp: 1700000000, body: '{"a":1}' })).toBe(
      `${expected(secret)} ${expected(next)}`,
    );
  });
});

describe('retry backoff', () => {
  const schedule = [1000, 5000, 60000];
  const noJitter = () => 0.5;

  it('follows the schedule and repeats the last value', () => {
    expect(
      [1, 2, 3, 4, 10].map((n) => retryDelayMs({ failedTries: n, scheduleMs: schedule, random: noJitter })),
    ).toEqual([1000, 5000, 60000, 60000, 60000]);
  });

  it('adds at most 10% jitter', () => {
    expect(retryDelayMs({ failedTries: 1, scheduleMs: schedule, random: () => 0 })).toBe(900);
    expect(retryDelayMs({ failedTries: 1, scheduleMs: schedule, random: () => 1 })).toBe(1100);
  });
});

describe('try outcome', () => {
  it.each([
    [200, null, 'succeeded'],
    [204, null, 'succeeded'],
    [301, 'redirect', 'retry'],
    [404, 'http_4xx', 'retry'],
    [410, 'http_4xx', 'dead'],
    [429, 'http_4xx', 'retry'],
    [503, 'http_5xx', 'retry'],
  ] as const)('status %i -> %s, %s', (status, errorClass, outcome) => {
    expect(classifyStatus(status)).toBe(errorClass);
    expect(decideOutcome({ statusCode: status, errorClass })).toBe(outcome);
  });

  it('gives up at once on a blocked address, retries network errors', () => {
    expect(decideOutcome({ statusCode: null, errorClass: 'ssrf_blocked' })).toBe('dead');
    expect(decideOutcome({ statusCode: null, errorClass: 'timeout' })).toBe('retry');
  });
});

describe('durations', () => {
  it('parses units and lists', () => {
    expect(parseDurationList('500ms,10s,2m,1h')).toEqual([500, 10_000, 120_000, 3_600_000]);
  });
  it('rejects junk', () => {
    expect(() => parseDuration('10')).toThrow();
    expect(() => parseDuration('ten s')).toThrow();
  });
});
