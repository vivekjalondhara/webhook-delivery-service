// ** Core **
import { createHmac, timingSafeEqual } from 'node:crypto';

// ** Types **
import type { VerifyResult } from '@/types/delivery.types';

// Standard Webhooks (https://www.standardwebhooks.com) signature:
//   HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<body>"), base64, prefixed "v1,".
// key = base64-decoded part of the secret after "whsec_".
const sign = (params: { secret: string; signedContent: string }): string => {
  const { secret, signedContent } = params;
  const keyBase64 = secret.slice('whsec_'.length);
  const key = Buffer.from(keyBase64, 'base64');
  const hmac = createHmac('sha256', key).update(signedContent).digest('base64');
  return `v1,${hmac}`;
};

// One signature per secret, space separated. During a rotation both the active and the retiring secret
// sign, so a receiver that still has the old secret, or already has the new one, accepts the delivery.
export const signWebhook = (params: {
  secrets: string[];
  webhookId: string;
  timestamp: number;
  body: string;
}): string => {
  const { secrets, webhookId, timestamp, body } = params;
  const signedContent = `${webhookId}.${timestamp}.${body}`;
  const signatures = secrets.map((secret) => sign({ secret, signedContent }));
  return signatures.join(' ');
};

// What a receiver does (reference implementation; the test receiver uses it):
//   1. reject a timestamp more than toleranceSeconds from now (stops replays of an old request)
//   2. sign "<webhook-id>.<webhook-timestamp>.<raw body>" with each secret it knows
//   3. accept if any "v1,..." in the header matches, compared in constant time
// Knowing both secrets during a rotation, or either one alone, is enough.
export const verifyWebhook = (params: {
  secrets: string[];
  headers: { id?: string; timestamp?: string; signature?: string };
  body: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): VerifyResult => {
  const { secrets, headers, body, nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = 300 } = params;
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return 'missing_headers';
  const sentAt = Number(timestamp);
  if (!Number.isInteger(sentAt) || Math.abs(nowSeconds - sentAt) > toleranceSeconds) return 'stale_timestamp';

  const received = signature.split(' ').map((part) => Buffer.from(part));
  const signedContent = `${id}.${sentAt}.${body}`;
  const expected = secrets.map((secret) => Buffer.from(sign({ secret, signedContent })));
  const matches = expected.some((mine) =>
    received.some((theirs) => theirs.length === mine.length && timingSafeEqual(theirs, mine)),
  );
  return matches ? 'valid' : 'bad_signature';
};
