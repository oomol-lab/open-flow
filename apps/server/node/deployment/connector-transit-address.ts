import { BlockList, isIP } from 'node:net'

// Keep the families separate because Node also matches IPv4 addresses against IPv4-mapped IPv6 rules.
const restrictedIPv4 = new BlockList()
const restrictedIPv6 = new BlockList()

for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  restrictedIPv4.addSubnet(network, prefix, 'ipv4')
  // The well-known NAT64 prefix preserves the IPv4 network in its low 32 bits.
  restrictedIPv6.addSubnet(`64:ff9b::${network}`, 96 + prefix, 'ipv6')
}

for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96], // IPv4-mapped
  ['64:ff9b:1::', 48], // Local NAT64 mappings are deployment-specific.
  ['2001::', 32], // Teredo
  ['2002::', 16], // 6to4
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10], // Deprecated site-local
  ['ff00::', 8],
] as const) {
  restrictedIPv6.addSubnet(network, prefix, 'ipv6')
}

export function isRestrictedTransitAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return restrictedIPv4.check(address, 'ipv4')
    case 6:
      return restrictedIPv6.check(address, 'ipv6')
    default:
      return true
  }
}

/** Early rejection for local host names and restricted IP literals; resolved names are checked at connect time. */
export function isRestrictedTransitHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal') {
    return true
  }
  return isIP(host) !== 0 && isRestrictedTransitAddress(host)
}
