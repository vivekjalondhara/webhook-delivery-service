// ** Core **
import express, { type Request, type Response } from 'express';

// ** Packages **
import Joi from 'joi';

// ** Utils **
import { verifyWebhook } from '@/utils/webhook-signature';

// ** Types **
import type { VerifyResult } from '@/types/delivery.types';
import { assertReceiverEnvironment } from './environment';

// Test receiver: a webhook endpoint we control, to make it misbehave in every way the service handles.
// Each name is its own endpoint: register http://receiver:4000/hooks/<name>, then set its behaviour
// with PUT /control/<name>. State is in memory; restarting the receiver resets it.
//
//   mode ok        200
//   mode status    reply `status` (e.g. 500, 404, 410, 429) with `body`
//   mode slow      wait `delay_ms`, then 200 (past DELIVERY_TIMEOUT_MS = timeout)
//   mode hang      never answer (timeout)
//   mode reset     drop the connection (conn_refused class)
//   mode redirect  302 to the cloud metadata address (never followed: redirect class)
//   mode flaky     503 for the first `fail_count` requests, then 200
//   mode big       200 with a 5 MB body (only MAX_RESPONSE_BYTES are read)
//   verify: true   401 unless the signature matches one of `secrets` (secret rotation demo)

const MODES = ['ok', 'status', 'slow', 'hang', 'reset', 'redirect', 'flaky', 'big'] as const;
type Mode = (typeof MODES)[number];

interface Behaviour {
  mode: Mode;
  status: number;
  body: string;
  delay_ms: number;
  fail_count: number;
  verify: boolean;
  secrets: string[];
}

interface Received {
  received_at: string;
  webhook_id: string | null;
  event_type: string | null;
  ordering_hint: unknown;
  signature: VerifyResult | 'not_checked'; // not_checked: no secrets set for this hook
  duplicate: boolean; // same webhook-id seen before: an at-least-once repeat
  replied: number | 'none' | 'reset';
}

interface Hook {
  behaviour: Behaviour;
  requests: number;
  seenIds: Set<string>;
  received: Received[];
}

const KEEP_RECEIVED = 200;
const BIG_BODY = 'x'.repeat(5 * 1024 * 1024);

const behaviourSchema = Joi.object<Behaviour>({
  mode: Joi.string()
    .valid(...MODES)
    .default('ok'),
  status: Joi.number().integer().min(100).max(599).default(500),
  body: Joi.string().max(2000).allow('').default(''),
  delay_ms: Joi.number().integer().min(0).max(600_000).default(0),
  fail_count: Joi.number().integer().min(0).default(3),
  verify: Joi.boolean().default(false),
  secrets: Joi.array()
    .items(Joi.string().pattern(/^whsec_/))
    .max(5)
    .default([]),
});

const hooks = new Map<string, Hook>();
const hookFor = (name: string): Hook => {
  let hook = hooks.get(name);
  if (!hook) {
    hook = {
      behaviour: behaviourSchema.validate({}).value as Behaviour,
      requests: 0,
      seenIds: new Set(),
      received: [],
    };
    hooks.set(name, hook);
  }
  return hook;
};

const header = (params: { req: Request; name: string }): string | undefined => {
  const { req, name } = params;
  return req.get(name) ?? undefined;
};

const parseBody = (raw: string): { type?: string; data?: unknown } => {
  try {
    return JSON.parse(raw) as { type?: string; data?: unknown };
  } catch {
    return {};
  }
};

const app = express();
app.disable('x-powered-by');

app.post('/hooks/:name', express.text({ type: '*/*', limit: '2mb' }), (req: Request, res: Response) => {
  const { name } = req.params;
  const hook = hookFor(name);
  const { behaviour } = hook;
  hook.requests += 1;

  const raw = typeof req.body === 'string' ? req.body : '';
  const webhookId = header({ req, name: 'webhook-id' }) ?? null;
  const timestamp = header({ req, name: 'webhook-timestamp' });
  const signatureHeader = header({ req, name: 'webhook-signature' });
  const signatureHeaders = { id: webhookId ?? undefined, timestamp, signature: signatureHeader };
  const signature = behaviour.secrets.length
    ? verifyWebhook({ secrets: behaviour.secrets, headers: signatureHeaders, body: raw })
    : 'not_checked';
  const parsed = parseBody(raw);
  const duplicate = webhookId !== null && hook.seenIds.has(webhookId);
  if (webhookId) hook.seenIds.add(webhookId);

  const record = (replied: Received['replied']) => {
    hook.received.unshift({
      received_at: new Date().toISOString(),
      webhook_id: webhookId,
      event_type: parsed.type ?? null,
      // Lets you check ordering by eye: put a counter in the payload, e.g. { "step": 1 }.
      ordering_hint: parsed.data,
      signature,
      duplicate,
      replied,
    });
    hook.received.length = Math.min(hook.received.length, KEEP_RECEIVED);
  };
  const reply = (replyParams: { status: number; body: string }) => {
    const { status, body } = replyParams;
    record(status);
    res.status(status).type('text/plain').send(body);
  };

  if (behaviour.verify && signature !== 'valid') return reply({ status: 401, body: `invalid signature: ${signature}` });

  switch (behaviour.mode) {
    case 'status':
      return reply({ status: behaviour.status, body: behaviour.body || `status ${behaviour.status}` });
    case 'slow':
      return setTimeout(() => reply({ status: 200, body: 'ok, slowly' }), behaviour.delay_ms);
    case 'hang':
      return record('none'); // never answers; the sender's timeout ends it
    case 'reset':
      record('reset');
      return req.socket.destroy();
    case 'redirect':
      record(302);
      return res.redirect(302, 'http://169.254.169.254/latest/meta-data/');
    case 'flaky':
      return hook.requests <= behaviour.fail_count
        ? reply({ status: 503, body: 'warming up' })
        : reply({ status: 200, body: 'ok' });
    case 'big':
      return reply({ status: 200, body: BIG_BODY });
    default:
      return reply({ status: 200, body: behaviour.body || 'ok' });
  }
});

app.put('/control/:name', express.json(), (req: Request, res: Response) => {
  const result = behaviourSchema.validate(req.body ?? {}, { abortEarly: false });
  if (result.error) return res.status(422).json({ error: result.error.message });
  const { value } = result;
  const { name } = req.params;
  const hook = hookFor(name);
  hook.behaviour = value;
  hook.requests = 0; // flaky counts from now
  return res.json({ name, behaviour: { ...value, secrets: `${value.secrets.length} set` } });
});

app.get('/control/:name', (req: Request, res: Response) => {
  const { name } = req.params;
  const hook = hookFor(name);
  const { behaviour } = hook;
  res.json({
    name,
    behaviour: { ...behaviour, secrets: `${behaviour.secrets.length} set` },
    requests: hook.requests,
    received: hook.received,
  });
});

app.delete('/control/:name', (req: Request, res: Response) => {
  const { name } = req.params;
  hooks.delete(name);
  res.json({ name, reset: true });
});

app.get('/control', (_req: Request, res: Response) => {
  const summary = [...hooks.entries()].map(([name, hook]) => ({
    name,
    mode: hook.behaviour.mode,
    requests: hook.requests,
  }));
  res.json(summary);
});

const port = Number(process.env.RECEIVER_PORT || 4000);
assertReceiverEnvironment();
app.listen(port, () => console.log(`Test receiver listening on :${port}`));
