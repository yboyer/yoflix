import { isIP } from 'node:net'
import { setTimeout } from 'node:timers/promises'

import type { ChainableCommander } from 'ioredis'
import { Redis } from 'ioredis'

export const jobs = 'yoflix:uploads'
export const results = 'yoflix:results'
export const jobIndex = 'yoflix:queued'
export const notifications = 'yoflix:notifications'
export const group = 'yoflix'

export async function connectRedis(url: string) {
  const { protocol, hostname } = new URL(url)
  const tls =
    protocol === 'rediss:' && !isIP(hostname.replace(/^\[|\]$/g, ''))
      ? { servername: hostname }
      : undefined
  const client = new Redis(url, {
    tls,
    protocol: 2,
    enableOfflineQueue: false,
    enableReadyCheck: false,
    autoResendUnfulfilledCommands: false,
  })
  client.on('error', error => console.error('[redis]', error.message))
  await new Promise<void>(resolve => client.once('ready', resolve))
  return client
}

type RedisConnection = Awaited<ReturnType<typeof connectRedis>>

export function decodeFields(fields: Buffer[]) {
  const decoded: Record<string, Buffer> = Object.create(null)
  for (let index = 0; index < fields.length; index += 2) {
    decoded[fields[index].toString()] = fields[index + 1]
  }
  return decoded
}

export async function executeTransaction(transaction: ChainableCommander) {
  const replies = await transaction.exec()
  if (!replies) throw new Error('Redis transaction aborted')
  for (const [error] of replies) {
    if (error) throw error
  }
}

export async function ensureGroup(redis: RedisConnection, stream: string) {
  try {
    await redis.xgroup('CREATE', stream, group, '0', 'MKSTREAM')
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('BUSYGROUP')) throw error
  }
}

export async function consume(
  redis: RedisConnection,
  stream: string,
  consumer: string,
  process: (id: string, fields: Record<string, Buffer>) => Promise<void>
) {
  let cursor = '0-0'
  for (;;) {
    try {
      const [nextId, claimed] = (await redis.callBuffer(
        'XAUTOCLAIM',
        stream,
        group,
        consumer,
        60_000,
        cursor,
        'COUNT',
        1
      )) as [Buffer, [Buffer, Buffer[]][]]
      cursor = nextId.toString()
      const entries = await redis.xreadgroupBuffer(
        'GROUP',
        group,
        consumer,
        'COUNT',
        1,
        'STREAMS',
        stream,
        '>'
      )
      for (const [id, fields] of [...claimed, ...(entries?.[0]?.[1] ?? [])]) {
        if (fields) await process(id.toString(), decodeFields(fields))
      }
    } catch (error) {
      console.error(`[${stream}]`, error)
    }
    await setTimeout(1000)
  }
}
