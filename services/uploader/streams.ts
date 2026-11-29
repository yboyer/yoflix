import { isIP } from 'node:net'
import { setTimeout } from 'node:timers/promises'

import { createClient, RESP_TYPES } from 'redis'

export const jobs = 'yoflix:uploads'
export const results = 'yoflix:results'
export const jobIndex = 'yoflix:queued'
export const notifications = 'yoflix:notifications'
export const group = 'yoflix'

export async function connectRedis(url: string) {
  const { protocol, hostname } = new URL(url)
  const socket =
    protocol === 'rediss:' && !isIP(hostname.replace(/^\[|\]$/g, ''))
      ? { tls: true as const, servername: hostname }
      : undefined
  const client = createClient({ url, socket, RESP: 2, disableOfflineQueue: true }).withTypeMapping({
    [RESP_TYPES.BLOB_STRING]: Buffer,
  })
  client.on('error', error => console.error('[redis]', error.message))
  await client.connect()
  return client
}

export type Redis = Awaited<ReturnType<typeof connectRedis>>

export async function ensureGroup(redis: Redis, stream: string) {
  try {
    await redis.xGroupCreate(stream, group, '0', { MKSTREAM: true })
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('BUSYGROUP')) throw error
  }
}

export async function consume(
  redis: Redis,
  stream: string,
  consumer: string,
  process: (id: string, fields: Record<string, Buffer>) => Promise<void>
) {
  let cursor = '0-0'
  for (;;) {
    try {
      const claimed = await redis.xAutoClaim(stream, group, consumer, 60_000, cursor, { COUNT: 1 })
      cursor = claimed.nextId.toString()
      const entries = await redis.xReadGroup(
        group,
        consumer,
        { key: stream, id: '>' },
        { COUNT: 1 }
      )
      for (const entry of [...claimed.messages, ...(entries?.[0]?.messages ?? [])]) {
        if (entry) await process(entry.id.toString(), entry.message as Record<string, Buffer>)
      }
    } catch (error) {
      console.error(`[${stream}]`, error)
    }
    await setTimeout(1000)
  }
}
