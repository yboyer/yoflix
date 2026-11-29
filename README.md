# Yoflix

Yoflix connects Jackett, Radarr, and Sonarr to AllDebrid. Uploader receives webhooks from Radarr and Sonarr, then watches for the `.torrent` files they write through the Torrent Blackhole download client.

## Local mode

Use this mode to run the full stack on one machine. Uploader sends torrents directly to AllDebrid. This mode runs without Redis or a separate worker.

1. Install Docker and Docker Compose.
2. Copy `.env.exemple` to `.env`. Set `ALLDEBRID_API_KEY` and leave `REDIS_URL` empty. Optionally set `JACKETT_API_KEY` to use a fixed Jackett API key on first boot.
3. Start the stack.

   ```sh
   docker compose up -d --build
   ```

4. Open Jackett and configure at least one indexer. With the repository's default port mappings, the web interfaces are [Jackett](http://localhost:8031), [Radarr](http://localhost:8032), and [Sonarr](http://localhost:8033).
5. Run the bootstrap job to configure Radarr and Sonarr.

   ```sh
   docker compose run --rm --build bootstrap
   ```

## Server mode

Use this mode to run Jackett, Radarr, Sonarr, and Uploader on a server and send torrents to AllDebrid from a separate machine.

### On the server

1. Run Redis 7 or later with persistent storage and enable append-only persistence (`appendonly yes`).
2. Mount the same persistent directory at `/data` in Radarr, Sonarr, and Uploader. Make sure the services can write to the directories they use.
3. Set `REDIS_URL` in Uploader's environment. Uploader only needs the Redis credentials in this mode. Keep the AllDebrid API key on the worker machine.
4. Start Uploader before the worker so it can create the consumer groups. Configure Radarr and Sonarr to send their webhooks to the server's Uploader on port `3000`. With the default Compose network, the webhook URL is `http://uploader:3000`.
5. Configure at least one Jackett indexer and run bootstrap. With the repository's Compose setup, use the same bootstrap command as in Local mode. If the services use a different network or deployment layout, provide the service URLs and mount the configuration files where bootstrap can read the API keys.

### On the worker machine

Use Node.js 26. In a local copy of the project, set these variables in `.env`:

- `REDIS_URL` — an address for the same Redis instance that the worker can reach.
- `ALLDEBRID_API_KEY` — your [AllDebrid API key](https://alldebrid.fr/apikeys/).

If the worker connects over the internet, use a `rediss://` URL with a trusted TLS certificate and a Redis account restricted to the two upload streams. The worker needs an outbound connection to Redis and AllDebrid. It runs without a shared filesystem or an inbound port.

```sh
npm ci
npm run worker
```

Run one Uploader and one worker for the same shared data directory.

### Release image

Run the **Release** workflow from the Actions tab on the default branch.
When semantic-release creates a GitHub release, the workflow publishes
`ghcr.io/yboyer/yoflix` with the release tag.
The image starts Uploader by default. Set `YOFLIX_SERVICE=worker` to start the worker.
On the worker machine, pass `REDIS_URL` and `ALLDEBRID_API_KEY` from the `.env` file.
Replace `v1.2.0` with your release tag:

```sh
docker run --rm --env-file .env -e YOFLIX_SERVICE=worker ghcr.io/yboyer/yoflix:v1.2.0
```

### How the queue works

1. Uploader adds the full binary `.torrent` file to `yoflix:uploads`.
2. The worker reads the file from Redis, sends it to AllDebrid, and records the result in `yoflix:results`.
3. Uploader keeps the result pending until it finds the matching webhook. It creates the placeholder files, then removes the completed Redis entries and the original torrent file.

Pending tasks can be retried after at least one minute. If the worker stops after AllDebrid accepts an upload but before Redis records the result, a retry can submit the file again.

## Shared directories

| Container path    | Purpose                                                      |
| ----------------- | ------------------------------------------------------------ |
| `/data/torrents`  | Torrent Blackhole output watched by Uploader                 |
| `/data/completed` | Torrent Blackhole watch folder                               |
| `/data/files`     | Radarr and Sonarr root folder and Uploader placeholder files |

## What bootstrap does

Bootstrap is a one-shot job for either mode. It waits for Jackett, Radarr, and Sonarr and reads their API keys from the service configuration when possible. It sets up the root folder, the Torrent Blackhole client, and the `Notifier` webhook. It also creates or updates the Torznab indexers from Jackett and synchronizes the quality profiles and custom formats.

Configure at least one indexer in Jackett before running bootstrap. Otherwise, it fails with `No configured Jackett indexers found`. Rerun bootstrap after changing its settings or profile configuration.

## Bootstrap config

Shared bootstrap config lives in:

- `services/bootstrap/config/config.json`

That file is applied to both Radarr and Sonarr.

Supported shape:

- `qualityProfiles[]`
  - `name`
  - `allowed`
  - `cutoff`
  - `formatScores`
  - optional: `upgradeAllowed`, `minFormatScore`, `cutoffFormatScore`, `minUpgradeFormatScore`
- `customFormats[]`
  - `name`
  - `type`: `regex` or `resolution`
  - `value`
  - optional: `negate`, `required`, `includeCustomFormatWhenRenaming`, `specName`

Bootstrap creates or updates resources by name. Extra resources already present in Radarr or Sonarr are left untouched.
