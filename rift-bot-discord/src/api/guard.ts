import dns from "node:dns";
import net from "node:net";
import type { LookupFunction } from "node:net";

/**
 * Address ranges a public bot must never connect to on a user's behalf (SSRF guard):
 * loopback, private networks, link-local (cloud metadata), CGNAT, multicast, reserved.
 */
const blocked = new net.BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(prefix, bits, "ipv4");
}
for (const [prefix, bits] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(prefix, bits, "ipv6");
}

export function isBlockedAddress(address: string): boolean {
  // also check ipv6
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blocked.check(mapped[1]!, "ipv4");
  const family = net.isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) return blocked.check(address, "ipv6");
  return true;
}

export class BlockedHostError extends Error {}

/**
 * DNS lookup used for the actual socket connection, so the check can't be bypassed by a
 * hostname that resolves differently between validation and connect (DNS rebinding).
 */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const bad = addresses.find((a) => isBlockedAddress(a.address));
    if (bad || addresses.length === 0) {
      return callback(new BlockedHostError(`${hostname} resolves to a private address`), "", 0);
    }
    if (options.all) return (callback as any)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export function assertHostAllowed(url: URL): void {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && isBlockedAddress(host)) {
    throw new BlockedHostError(`${host} is a private address`);
  }
}
