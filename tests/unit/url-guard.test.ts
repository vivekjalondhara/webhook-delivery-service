import { ENDPOINT_MESSAGES } from '@/modules/endpoints/constants/endpoint.constant';
import { assertPublicUrl } from '@/utils/url-guard';

const { ERROR } = ENDPOINT_MESSAGES;

// IP literals and localhost only: these resolve without network access.
describe('assertPublicUrl', () => {
  it.each([
    'https://127.0.0.1/hook',
    'https://localhost/hook',
    'https://10.1.2.3/hook',
    'https://172.16.0.1/hook',
    'https://192.168.1.1/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/hook',
    'https://0.0.0.0/hook',
    'https://[::1]/hook',
    'https://[fd00::1]/hook',
    'https://[fe80::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[2002:7f00:1::]/hook', // 6to4 wrapping 127.0.0.1
    'https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/hook', // Teredo
  ])('rejects internal address %s', async (url) => {
    await expect(assertPublicUrl(url)).rejects.toMatchObject({ status: 422, message: ERROR.URL_PRIVATE });
  });

  it.each([
    ['http://93.184.216.34/hook', ERROR.URL_NOT_HTTPS],
    ['https://user:pass@93.184.216.34/hook', ERROR.URL_HAS_CREDENTIALS],
    ['not a url', ERROR.URL_INVALID],
  ])('rejects %s', async (url, message) => {
    await expect(assertPublicUrl(url)).rejects.toMatchObject({ status: 422, message });
  });

  it.each(['https://93.184.216.34/hook', 'https://[2606:4700:4700::1111]/hook'])(
    'accepts public address %s',
    async (url) => {
      await expect(assertPublicUrl(url)).resolves.toBeUndefined();
    },
  );
});
