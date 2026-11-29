import { randomUUID } from 'node:crypto'
import path from 'node:path'

import { cleanEnv, str } from 'envalid'

import { sendToAlldebrid } from '../uploader/alldebrid.ts'
import { connectRedis, consume, group, jobs, results } from '../uploader/streams.ts'

const env = cleanEnv(process.env, {
  REDIS_URL: str(),
  ALLDEBRID_API_KEY: str(),
})

const redis = await connectRedis(env.REDIS_URL)
await consume(redis, jobs, randomUUID(), async (id, fields) => {
  const filename = path.basename(fields.filename.toString())
  await sendToAlldebrid(fields.torrent, filename, env.ALLDEBRID_API_KEY)
  await redis.multi().xAdd(results, '*', { jobId: id }).xAck(jobs, group, id).exec()
  console.log('[worker] Uploaded', filename)
})
