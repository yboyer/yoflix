import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'

import chokidar from 'chokidar'
import { cleanEnv, str } from 'envalid'
import fastify from 'fastify'
import natural from 'natural'
// @ts-expect-error
import parser from 'parse-torrent'

import { sendToAlldebrid } from './alldebrid.ts'
import {
  connectRedis,
  consume,
  decodeFields,
  ensureGroup,
  executeTransaction,
  group,
  jobIndex,
  jobs,
  notifications,
  results,
} from './streams.ts'

///

const api = fastify({
  logger: true,
  disableRequestLogging: true,
})

const env = cleanEnv(process.env, {
  ALLDEBRID_API_KEY: str({ default: '' }),
  REDIS_URL: str({ default: '' }),
})

const base = `${!env.isProd ? '.' : ''}${path.sep}`

const config = {
  ALLDEBRID_API_KEY: env.ALLDEBRID_API_KEY,
  events: ['Upgrade', 'Grab'],
  torrentDir: path.join(base, 'data', 'torrents'),
  fileDir: path.join(base, 'data', 'files'),
}

type Release = { folder: string; name: string; overwrite?: boolean }

const done: Release[] = []
if (!env.REDIS_URL && !env.ALLDEBRID_API_KEY) {
  throw new Error('ALLDEBRID_API_KEY is required when REDIS_URL is not set')
}

const redis = env.REDIS_URL ? await connectRedis(env.REDIS_URL) : undefined

function within(root: string, filename: string) {
  const absoluteRoot = path.resolve(root)
  const target = path.resolve(absoluteRoot, filename.replace(/^\/+/, ''))
  if (!target.startsWith(absoluteRoot + path.sep)) throw new Error('Invalid data path')
  return target
}

async function createFile(dir: string, filename: string) {
  const file = within(dir, filename)
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  try {
    await fs.promises.writeFile(file, '', { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

function matchesRelease(release: Release, name: string) {
  return release.name === name || natural.JaroWinklerDistance(release.name, name) > 0.95
}

async function createPlaceholders(release: Release, torrent: Buffer) {
  const parsedTorrent = await parser(torrent)
  if (release.overwrite) {
    const dir = within(config.fileDir, release.folder)
    const filename = `${release.name}.mkv`
    const file = within(dir, filename)
    try {
      if ((await fs.promises.stat(file)).size === 0) return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await fs.promises.rm(dir, { recursive: true, force: true })
    await createFile(dir, filename)
  } else if ('files' in parsedTorrent && parsedTorrent.files?.length) {
    for (const file of parsedTorrent.files) {
      const dir = within(config.fileDir, release.folder)
      await createFile(dir, path.join(path.dirname(file.path), file.name))
    }
  }
}

function torrentId(filename: string, torrent: Buffer) {
  return createHash('sha256').update(filename).update('\0').update(torrent).digest('hex')
}

async function enqueueTorrents() {
  if (!redis) return
  for (;;) {
    try {
      const entries = await fs.promises.readdir(config.torrentDir, {
        recursive: true,
        withFileTypes: true,
      })
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.torrent')) continue
        const file = path.join(entry.parentPath, entry.name)
        const filename = path.relative(config.torrentDir, file)
        try {
          const torrent = await fs.promises.readFile(file)
          const digest = torrentId(filename, torrent)
          if (await redis.hexists(jobIndex, digest)) continue
          await parser(torrent)
          await redis.eval(
            `if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then
               local id = redis.call('XADD', KEYS[2], '*', 'digest', ARGV[1], 'filename', ARGV[2], 'torrent', ARGV[3])
               redis.call('HSET', KEYS[1], ARGV[1], id)
             end`,
            2,
            jobIndex,
            jobs,
            digest,
            filename,
            torrent
          )
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[uploader]', error)
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[uploader]', error)
    }
    await setTimeout(5000)
  }
}

if (redis) {
  await ensureGroup(redis, jobs)
  await ensureGroup(redis, results)
  void enqueueTorrents()
  void consume(redis, results, randomUUID(), async (id, fields) => {
    const jobId = fields.jobId.toString()
    const [job] = await redis.xrangeBuffer(jobs, jobId, jobId, 'COUNT', 1)
    const transaction = redis.multi()
    if (job) {
      const { digest, filename: storedName, torrent } = decodeFields(job[1])
      const filename = storedName.toString()
      const file = within(config.torrentDir, filename)

      const saved = await redis.hgetall(notifications)
      const release = Object.values(saved)
        .map(value => JSON.parse(value) as Release)
        .find(value => matchesRelease(value, path.parse(filename).name))

      if (release) {
        await createPlaceholders(release, torrent)
        transaction.hdel(notifications, release.name)
      }
      try {
        if (torrentId(filename, await fs.promises.readFile(file)) === digest.toString()) {
          await fs.promises.unlink(file)
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }

      transaction.hdel(jobIndex, digest).xdel(jobs, jobId)
      console.log('[uploader] Completed', filename)
    }
    await executeTransaction(transaction.xack(results, group, id).xdel(results, id))
  })
} else {
  chokidar
    .watch(config.torrentDir, { persistent: true, ignoreInitial: true })
    .on('all', async (event, file) => {
      if ((event !== 'add' && event !== 'change') || !file.endsWith('.torrent')) return
      try {
        const torrent = await fs.promises.readFile(file)
        await parser(torrent)
        await sendToAlldebrid(torrent, path.basename(file), config.ALLDEBRID_API_KEY)
        const index = done.findIndex(release => matchesRelease(release, path.parse(file).name))
        if (index >= 0) {
          await createPlaceholders(done[index], torrent)
          done.splice(index, 1)
        }
        await fs.promises.unlink(file)
      } catch (error) {
        console.error(error)
      }
    })
}

api.post<{
  Body: {
    eventType: string
    movie?: { folderPath: string; title: string }
    series?: { path: string }
    release: { releaseTitle: string }
  }
}>('/', async ({ body, log }) => {
  if (config.events.includes(body.eventType)) {
    log.info(body.release.releaseTitle)
    const releases: Release[] = []
    if (body.movie) {
      releases.push({
        folder: body.movie.folderPath.replace(config.fileDir, ''),
        name: body.release.releaseTitle,
        overwrite: true,
      })
    }
    if (body.series) {
      releases.push({
        folder: body.series.path.replace(config.fileDir, ''),
        name: body.release.releaseTitle,
      })
    }
    for (const release of releases) {
      if (redis) await redis.hset(notifications, release.name, JSON.stringify(release))
      else done.push(release)
    }
  }
  return {}
})

await api.listen({
  port: 3000,
  host: '0.0.0.0',
})
