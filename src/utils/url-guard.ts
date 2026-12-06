// ** Core **
import { lookup as lookupCallback, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { BlockList, type LookupFunction } from 'node:net';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { HttpError } from '@/common/http-error';

// ** Constants **
import { ENDPOINT_MESSAGES } from '@/modules/endpoints/constants/endpoint.constant';

// Addresses a customer URL must never reach: our own network, the machine itself, cloud metadata.
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, includes cloud metadata 169.254.169.254
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
] as const)
  blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64: also maps to IPv4
  ['2001::', 32], // Teredo: tunnels to an IPv4 address (obsolete)
  ['2002::', 16], // 6to4: 2002:7f00:1:: wraps 127.0.0.1 (obsolete)
  ['fc00::', 7], // unique local (private)
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const)
  blocked.addSubnet(network, prefix, 'ipv6');
// No ::ffff:0:0/96 rule: BlockList already checks IPv4-mapped IPv6 (::ffff:127.0.0.1) against the IPv4 rules.

export const isInternalAddress = (params: { address: string; family: number }): boolean => {
  const { address, family } = params;
  const type = family === 6 ? 'ipv6' : 'ipv4';
  return blocked.check(address, type);
};

// Thrown by guardedLookup; the sender reports it as error class ssrf_blocked.
export class SsrfBlockedError extends Error {
  constructor(hostname: string) {
    super(`${hostname} resolves to a private or internal address`);
    this.name = 'SsrfBlockedError';
  }
}

// DNS lookup for outgoing webhook requests. Node connects to exactly the addresses this returns, so the
// check and the connection use the same IPs: a host that answered with a public IP when the URL was saved
// cannot switch to an internal one at send time (DNS rebinding).
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  lookupCallback(hostname, { ...options, all: true, verbatim: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, '', 0);
    if (addresses.some(({ address, family }) => isInternalAddress({ address, family }))) {
      return callback(new SsrfBlockedError(hostname), '', 0);
    }
    // Node asks for every address (all: true) when it tries several (autoSelectFamily), else one.
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

// SSRF_ALLOWLIST_HOSTS: the Docker test receiver, which has a private IP and plain http. Exact
// hostname match; the setting is empty by default and must stay empty in production.
export const isAllowlistedHost = (hostname: string): boolean => env.ssrfAllowlistHosts.includes(hostname.toLowerCase());

export const assertPublicUrl = async (rawUrl: string): Promise<void> => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.URL_INVALID);
  }

  if (url.username || url.password) throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.URL_HAS_CREDENTIALS);
  if (isAllowlistedHost(url.hostname)) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.URL_NOT_HTTPS);
    return;
  }
  if (url.protocol !== 'https:') throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.URL_NOT_HTTPS);

  const host = url.hostname.replace(/^\[|\]$/g, ''); // IPv6 literals come wrapped in brackets
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.URL_NOT_RESOLVED);
  }

  // Every address must be public: a host can return one public and one private address.
  if (addresses.some(({ address, family }) => isInternalAddress({ address, family }))) {
    throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.URL_PRIVATE);
  }
};
