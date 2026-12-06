// SSRF_ALLOWLIST_HOSTS is read when env loads, so this file loads the guard with it set.
const load = (hosts: string) => {
  process.env.SSRF_ALLOWLIST_HOSTS = hosts;
  let guard: typeof import('@/utils/url-guard') | undefined;
  jest.isolateModules(() => {
    guard = require('@/utils/url-guard');
  });
  return guard as typeof import('@/utils/url-guard');
};

afterAll(() => {
  delete process.env.SSRF_ALLOWLIST_HOSTS;
});

describe('SSRF allowlist (test receiver only)', () => {
  it('lets only the listed hostname use http and a private address', async () => {
    const { assertPublicUrl } = load('receiver');
    await expect(assertPublicUrl('http://receiver:4000/hooks/a')).resolves.toBeUndefined();
    await expect(assertPublicUrl('http://other:4000/hooks/a')).rejects.toMatchObject({ status: 422 });
    await expect(assertPublicUrl('https://127.0.0.1/hook')).rejects.toMatchObject({ status: 422 });
    await expect(assertPublicUrl('http://user:pw@receiver/hooks/a')).rejects.toMatchObject({ status: 422 });
  });

  it('allows nothing by default', async () => {
    const { assertPublicUrl, isAllowlistedHost } = load('');
    expect(isAllowlistedHost('receiver')).toBe(false);
    await expect(assertPublicUrl('http://receiver:4000/hooks/a')).rejects.toMatchObject({ status: 422 });
  });
});
