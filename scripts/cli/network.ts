import { isIPv4 } from 'node:net';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { isPrivateLanOrLoopbackHost } from '../../src/server/accounts/auth';

const VIRTUAL_INTERFACE_PREFIXES = [
  'docker',
  'br-',
  'veth',
  'virbr',
  'tun',
  'tap',
  'cni',
  'flannel',
  'kube',
  'wg',
  'tailscale',
  'vmnet',
  'vboxnet',
];

function isVirtualInterface(name: string): boolean {
  const lower = name.toLowerCase();
  return VIRTUAL_INTERFACE_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function subnetPriority(ip: string): number {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  return 2;
}

function candidateScore(interfaceName: string, ip: string): number {
  const virtualPenalty = isVirtualInterface(interfaceName) ? 10 : 0;
  return virtualPenalty + subnetPriority(ip);
}

/**
 * 探测本机非内部私有 IPv4 地址（去重，RFC 1918 局域网段优先且虚拟网卡靠后）。
 */
export function detectLanIpv4Addresses(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): string[] {
  const bestByIp = new Map<string, { score: number; order: number }>();
  let order = 0;

  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      const family = entry.family as unknown;
      if (family !== 'IPv4' && family !== 4) continue;
      if (entry.internal) continue;

      const ip = entry.address.trim();
      if (!isIPv4(ip) || ip.startsWith('127.') || !isPrivateLanOrLoopbackHost(ip)) {
        continue;
      }

      const score = candidateScore(interfaceName, ip);
      const existing = bestByIp.get(ip);
      if (!existing || score < existing.score) {
        bestByIp.set(ip, { score, order: existing?.order ?? order });
      }
      order += 1;
    }
  }

  return [...bestByIp.entries()]
    .sort(([, left], [, right]) => left.score - right.score || left.order - right.order)
    .map(([ip]) => ip);
}
