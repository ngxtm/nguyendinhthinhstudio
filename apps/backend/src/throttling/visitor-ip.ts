import { BlockList, isIP } from 'node:net';

// https://www.cloudflare.com/ips/ (checked 2026-12-24). If Cloudflare adds a
// range that is missing here, its visitors share the limit of the Cloudflare
// address they came through.
const CLOUDFLARE_IPV4 = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];
const CLOUDFLARE_IPV6 = [
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

const cloudflare = new BlockList();
for (const [ranges, family] of [
  [CLOUDFLARE_IPV4, 'ipv4'],
  [CLOUDFLARE_IPV6, 'ipv6'],
] as const) {
  for (const range of ranges) {
    const [address, prefix] = range.split('/');
    cloudflare.addSubnet(address, Number(prefix), family);
  }
}

function isCloudflare(ip: string): boolean {
  const version = isIP(ip);
  return version !== 0 && cloudflare.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}

/** One IPv6 connection owns a whole /64, so its addresses count as one. */
function ipv6Network(ip: string): string {
  // URL writes the address in its shortest form, without leading zeros.
  const address = new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1);
  const [head, tail = ''] = address.split('::');
  const start = head.split(':').filter(Boolean);
  const end = tail.split(':').filter(Boolean);
  const zeros = Array<string>(8 - start.length - end.length).fill('0');
  return `${[...start, ...zeros, ...end].slice(0, 4).join(':')}::/64`;
}

/**
 * Who a request counts against. `connectingIp` is the address that reached our
 * proxy. CF-Connecting-IP is used only when that address is Cloudflare's,
 * because anyone else can write any value in the header.
 */
export function visitorKey(
  connectingIp: string | undefined,
  cfConnectingIp: string | string[] | undefined,
): string {
  const connecting = (connectingIp ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
  const visitor =
    typeof cfConnectingIp === 'string' &&
    isIP(cfConnectingIp) !== 0 &&
    isCloudflare(connecting)
      ? cfConnectingIp
      : connecting;
  return isIP(visitor) === 6 ? ipv6Network(visitor) : visitor;
}
