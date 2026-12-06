import { sendWebhook } from '@/utils/webhook-sender';

const request = (url: string) => ({ url, headers: {}, body: '{}', timeoutMs: 2000, maxResponseBytes: 1024 });

describe('sendWebhook safety', () => {
  it.each([
    'https://127.0.0.1/hook',
    'https://[::1]/hook',
    'https://169.254.169.254/latest',
    'http://93.184.216.34/hook',
  ])('never connects to %s', async (url) => {
    const result = await sendWebhook(request(url));
    expect(result).toMatchObject({ statusCode: null, errorClass: 'ssrf_blocked' });
  });

  it('blocks a hostname that resolves to an internal address', async () => {
    const result = await sendWebhook(request('https://localhost/hook'));
    expect(result).toMatchObject({ statusCode: null, errorClass: 'ssrf_blocked' });
  });

  it('reports an unknown host as dns', async () => {
    const result = await sendWebhook(request('https://does-not-exist.invalid/hook'));
    expect(result).toMatchObject({ statusCode: null, errorClass: 'dns' });
  });
});
