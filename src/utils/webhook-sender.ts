// ** Core **
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';

// ** Utils **
import { classifyStatus } from './delivery-outcome';
import { guardedLookup, isAllowlistedHost, isInternalAddress, SsrfBlockedError } from './url-guard';

// ** Types **
import type { ErrorClass } from '@/db/types/delivery.types';
import type { WebhookRequest, WebhookResult } from '@/types/delivery.types';

const SNIPPET_CHARS = 512;

const retryAfterMs = (value: string | undefined): number | null => {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
};

// Connections stay open and are reused for the next delivery to the same host and port: no new TCP and
// TLS handshake (50-150 ms) per webhook. Safe with the SSRF guard: a socket is checked when it is
// opened (guardedLookup) and stays bound to that address, so reuse cannot reach a new, internal one.
// Idle sockets close after 30 s; at most 10 idle per host, so 50,000 endpoints do not hold 50,000 sockets.
const agentOptions = { keepAlive: true, maxFreeSockets: 10, timeout: 30_000, scheduling: 'lifo' as const };
const httpAgent = new http.Agent(agentOptions);
const httpsAgent = new https.Agent(agentOptions);

// The response is shown to the tenant and to the AI diagnosis: hide anything that looks like a secret
// or a signature, in case the receiver echoes our headers back.
const toSnippet = (chunks: Buffer[]): string | null => {
  if (!chunks.length) return null;
  return Buffer.concat(chunks)
    .toString('utf8')
    .slice(0, SNIPPET_CHARS)
    .replace(/whsec_[A-Za-z0-9+/=]+/g, 'whsec_***')
    .replace(/v1,[A-Za-z0-9+/=]{20,}/g, 'v1,***');
};

const classifyError = (error: NodeJS.ErrnoException): ErrorClass => {
  if (error instanceof SsrfBlockedError) return 'ssrf_blocked';
  const code = error.code ?? '';
  if (error.name === 'AbortError' || error.name === 'TimeoutError' || code === 'ETIMEDOUT') return 'timeout';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA') return 'dns';
  if (/CERT|SSL|TLS|UNABLE_TO_/.test(code)) return 'tls';
  return 'conn_refused'; // refused, reset, unreachable: the connection itself failed
};

// One HTTPS POST. Never throws: every failure becomes an error class, so the caller always has a result
// to record. Safety rules: https only; no request to an internal address (the IPs are checked in the
// same DNS lookup the connection uses); redirects are not followed; one deadline covers the whole try;
// at most maxResponseBytes of the response are read.
export const sendWebhook = (request: WebhookRequest): Promise<WebhookResult> =>
  new Promise((resolve) => {
    const startedAt = Date.now();
    let settled = false;
    const finish = (result: {
      statusCode: number | null;
      errorClass: ErrorClass | null;
      responseSnippet: string | null;
      retryAfterMs?: number | null;
    }) => {
      if (settled) return;
      settled = true;
      const { statusCode, errorClass, responseSnippet } = result;
      const durationMs = Date.now() - startedAt;
      resolve({ statusCode, errorClass, responseSnippet, retryAfterMs: result.retryAfterMs ?? null, durationMs });
    };

    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return finish({ statusCode: null, errorClass: 'dns', responseSnippet: null });
    }
    const allowlisted = isAllowlistedHost(url.hostname); // the test receiver only
    if (!allowlisted) {
      if (url.protocol !== 'https:')
        return finish({ statusCode: null, errorClass: 'ssrf_blocked', responseSnippet: null });
      // Node skips the DNS lookup for an IP literal, so guardedLookup never sees it: check it here.
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const ipFamily = isIP(host);
      const internal = ipFamily ? isInternalAddress({ address: host, family: ipFamily }) : false;
      if (internal) return finish({ statusCode: null, errorClass: 'ssrf_blocked', responseSnippet: null });
    }

    const isHttp = url.protocol === 'http:';
    const transport = isHttp ? http : https;
    const agent = isHttp ? httpAgent : httpsAgent;
    const signal = AbortSignal.timeout(request.timeoutMs); // one deadline, also over the resend below

    const send = (firstTry: boolean): void => {
      const outgoing = transport.request(
        url,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(request.body)),
            'user-agent': 'webhook-delivery/1.0',
            ...request.headers,
          },
          agent,
          lookup: allowlisted ? undefined : guardedLookup,
          signal,
        },
        (response) => {
          const statusCode = response.statusCode ?? 0;
          const responseRetryAfterMs = retryAfterMs(response.headers['retry-after']);
          const chunks: Buffer[] = [];
          let received = 0;

          response.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received > request.maxResponseBytes) {
              response.destroy(); // enough: the status code is what decides the outcome
              return;
            }
            chunks.push(chunk);
          });
          const done = () => {
            const errorClass = classifyStatus(statusCode);
            const responseSnippet = toSnippet(chunks);
            finish({ statusCode, errorClass, responseSnippet, retryAfterMs: responseRetryAfterMs });
          };
          response.on('end', done);
          response.on('close', done);
          response.on('error', done);
        },
      );

      outgoing.on('error', (error: NodeJS.ErrnoException) => {
        // The receiver closed an idle kept-alive socket just as we reused it: not the receiver failing.
        // Send once more on a fresh connection (Node's documented pattern for reused sockets).
        if (firstTry && outgoing.reusedSocket && error.code === 'ECONNRESET' && !signal.aborted) return send(false);
        const errorClass = classifyError(error);
        finish({ statusCode: null, errorClass, responseSnippet: null });
      });
      outgoing.end(request.body);
    };
    send(true);
  });
