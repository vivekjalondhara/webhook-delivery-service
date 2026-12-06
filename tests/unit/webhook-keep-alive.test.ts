// ** Core **
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

// The local test server is http on localhost: allowed only for an allowlisted host, read when env loads.
const loadSender = (): typeof import('@/utils/webhook-sender') => {
  process.env.SSRF_ALLOWLIST_HOSTS = 'localhost';
  let sender: typeof import('@/utils/webhook-sender') | undefined;
  jest.isolateModules(() => {
    sender = require('@/utils/webhook-sender');
  });
  return sender as typeof import('@/utils/webhook-sender');
};

let server: Server;
let url: string;
let connections = 0;
let requests = 0;
let retryAfter: string | undefined;
let dropSecondRequestOnSocket = false;
const requestsPerSocket = new Map<Socket, number>();

beforeAll(async () => {
  server = createServer((req, res) => {
    requests += 1;
    const onThisSocket = (requestsPerSocket.get(req.socket) ?? 0) + 1;
    requestsPerSocket.set(req.socket, onThisSocket);
    req.resume();
    req.on('end', () => {
      // Like a receiver closing an idle keep-alive socket just as we reuse it.
      if (dropSecondRequestOnSocket && onThisSocket === 2) return req.socket.destroy();
      res.writeHead(retryAfter ? 429 : 200, retryAfter ? { 'retry-after': retryAfter } : undefined).end('ok');
    });
  });
  server.on('connection', () => (connections += 1));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}/hook`;
});

beforeEach(() => {
  connections = 0;
  requests = 0;
  retryAfter = undefined;
  dropSecondRequestOnSocket = false;
});

afterAll(async () => {
  delete process.env.SSRF_ALLOWLIST_HOSTS;
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const request = () => ({ url, headers: {}, body: '{}', timeoutMs: 2000, maxResponseBytes: 1024 });

describe('sendWebhook keep-alive', () => {
  it('reuses one connection for several deliveries to the same host', async () => {
    const { sendWebhook } = loadSender();
    for (let i = 0; i < 3; i += 1) {
      await expect(sendWebhook(request())).resolves.toMatchObject({ statusCode: 200, errorClass: null });
    }
    expect(requests).toBe(3);
    expect(connections).toBe(1);
  });

  it('sends again on a fresh connection when the receiver dropped the reused one', async () => {
    const { sendWebhook } = loadSender();
    dropSecondRequestOnSocket = true;
    await expect(sendWebhook(request())).resolves.toMatchObject({ statusCode: 200 });
    await expect(sendWebhook(request())).resolves.toMatchObject({ statusCode: 200, errorClass: null });
    expect(connections).toBe(2); // the dropped one, then a fresh one
    expect(requests).toBe(3);
  });

  it('reads Retry-After from the receiver response', async () => {
    const { sendWebhook } = loadSender();
    retryAfter = '7';
    await expect(sendWebhook(request())).resolves.toMatchObject({ statusCode: 429, retryAfterMs: 7000 });
  });
});
