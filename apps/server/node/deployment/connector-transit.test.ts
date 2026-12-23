import type { LookupAddress } from 'node:dns'
import type { AddressInfo, IPVersion, SocketAddress } from 'node:net'

import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRestrictedTransitAddress } from './connector-transit-address.ts'
import { ConnectorClient } from './connector.ts'

const resolved = vi.hoisted(() => new Map<string, readonly LookupAddress[] | Error>())
// Addresses a test explicitly treats as public, so local servers can exercise the external download path.
const publicForTest = vi.hoisted(() => new Set<string>())

vi.mock('node:net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:net')>()
  class TestBlockList extends actual.BlockList {
    override check(address: string | SocketAddress, family?: IPVersion): boolean {
      if (typeof address !== 'string') return super.check(address)
      return !publicForTest.has(address) && super.check(address, family)
    }
  }
  return { ...actual, BlockList: TestBlockList }
})

vi.mock('node:dns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns')>()
  return {
    ...actual,
    lookup: (hostname: string, options: unknown, callback: (error: Error | null, addresses?: readonly LookupAddress[]) => void) => {
      const result = resolved.get(hostname)
      if (result === undefined) return actual.lookup(hostname, options as never, callback as never)
      queueMicrotask(() => (result instanceof Error ? callback(result) : callback(null, result)))
    },
  }
})

it.each(['8.8.8.8', '64:ff9b::808:808', '2001:4860:4860::8888'])('allows public address %s', (address) => {
  expect(isRestrictedTransitAddress(address)).toBe(false)
})

describe('Connector transit file download address checks', () => {
  let hits = 0
  let port = 0
  const server = createServer((_request, response) => {
    hits += 1
    response.end('internal secret')
  })

  beforeEach(async () => {
    hits = 0
    resolved.clear()
    publicForTest.clear()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  const client = new ConnectorClient('https://connector.example', 'tok')

  it('rejects a public host name that resolves to a loopback address before connecting', async () => {
    resolved.set('files.rebind.example', [{ address: '127.0.0.1', family: 4 }])

    await expect(client.downloadTransitFile(`http://files.rebind.example:${port}/secret`, new AbortController().signal)).rejects.toMatchObject({
      code: 'connector.unavailable',
      retryable: false,
      message: 'Connector transit download URL resolved to a restricted address.',
    })
    expect(hits).toBe(0)
  })

  it('rejects when any resolved address is restricted', async () => {
    resolved.set('mixed.rebind.example', [
      { address: '93.184.215.14', family: 4 },
      { address: 'fd00::1', family: 6 },
    ])

    await expect(client.downloadTransitFile(`http://mixed.rebind.example:${port}/secret`, new AbortController().signal)).rejects.toMatchObject({
      message: 'Connector transit download URL resolved to a restricted address.',
    })
    expect(hits).toBe(0)
  })

  it('does not treat host names that merely start with IPv6 private prefixes as restricted', async () => {
    resolved.set('fdroid.example', new Error('ENOTFOUND'))

    await expect(client.downloadTransitFile('https://fdroid.example/file.apk', new AbortController().signal)).rejects.toMatchObject({
      message: 'Connector transit download host could not be resolved.',
    })
  })

  it.each([
    '::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    '0:0:0:0:0:ffff:808:808',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::10.0.0.1',
    '64:ff9b:1::1',
    '2001:0::1',
    '2002:a9fe:a9fe::',
    'fec0::1',
  ])('rejects %s both as a literal and in DNS answers', async (address) => {
    const signal = new AbortController().signal
    await expect(client.downloadTransitFile(`http://[${address}]/x`, signal)).rejects.toMatchObject({
      message: 'Connector transit download URL targets a restricted host.',
    })
    resolved.set('files.example', [{ address, family: 6 }])
    await expect(client.downloadTransitFile('http://files.example/x', signal)).rejects.toMatchObject({
      message: 'Connector transit download URL resolved to a restricted address.',
    })
  })

  it('accepts HTTP 205 responses with an empty body', async () => {
    const edge = createServer((_request, response) => {
      response.writeHead(205)
      response.end()
    })
    await new Promise<void>((resolve) => edge.listen(0, '127.0.0.1', resolve))
    try {
      publicForTest.add('127.0.0.1')
      resolved.set('reset.edge.example', [{ address: '127.0.0.1', family: 4 }])
      const { port: edgePort } = edge.address() as AddressInfo

      const result = await client.downloadTransitFile(`http://reset.edge.example:${edgePort}/file`, new AbortController().signal)
      expect(result.content.byteLength).toBe(0)
    } finally {
      await new Promise<void>((resolve) => edge.close(() => resolve()))
    }
  })

  it('rejects protocol upgrade responses instead of hanging', async () => {
    const edge = createTcpServer((socket) => {
      socket.once('data', () => {
        socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
      })
    })
    await new Promise<void>((resolve) => edge.listen(0, '127.0.0.1', resolve))
    try {
      publicForTest.add('127.0.0.1')
      resolved.set('upgrade.edge.example', [{ address: '127.0.0.1', family: 4 }])
      const { port: edgePort } = edge.address() as AddressInfo

      await expect(client.downloadTransitFile(`http://upgrade.edge.example:${edgePort}/file`, new AbortController().signal)).rejects.toMatchObject({
        code: 'connector.unavailable',
        retryable: false,
        message: 'Connector transit file download does not support protocol upgrades.',
      })
    } finally {
      await new Promise<void>((resolve) => edge.close(() => resolve()))
    }
  })
})
