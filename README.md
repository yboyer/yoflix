<p align="center">
  <img src="docs/services.svg" width="292" alt="Sonarr, Radarr, Jackett, AllDebrid">
</p>

<h1 align="center">Yoflix</h1>

Search your Jackett indexers as usual. When Radarr or Sonarr grabs a release, Yoflix automatically uploads the `.torrent` file to AllDebrid.

**Local files are empty placeholders.** Yoflix uses the matching webhook from Radarr or Sonarr to create them. It does not download the video.

> [!WARNING]
> Use a dedicated directory for `/data/files`. When Yoflix creates a movie placeholder, it can delete the entire movie folder and its contents. Keep your existing media library separate.

## How Yoflix works

```mermaid
flowchart TD
    apps["Radarr / Sonarr"] <-->|Search and results| jackett["Jackett"]
    apps -->|Torrent Blackhole| file[".torrent file"]
    apps -->|Grab or upgrade webhook| uploader["Yoflix Uploader"]
    file --> uploader
    uploader -->|Submit torrent| debrid["AllDebrid"]
    uploader -->|Create placeholders| library["/data/files"]
    style uploader fill:#ff7052,color:#141321,stroke:#141321
```

## Choose a mode

AllDebrid doesn't allow uploads from hosted servers. **Server mode** lets you keep Jackett, Radarr, Sonarr, and Uploader on your server while a worker on your home network handles uploads. The worker retrieves each `.torrent` file from Redis and sends it to AllDebrid over your home connection.

```mermaid
flowchart TD
    subgraph local["Local mode"]
        direction LR
        subgraph localHome["Home network"]
            direct["Uploader"]
        end
        direct -->|Upload| target["AllDebrid"]
    end
    subgraph server["Server mode"]
        direction LR
        subgraph hosted["Hosted server"]
            source["Uploader"] <-->|Torrents<br/>and results| queue[("Redis")]
        end
        subgraph home["Home network"]
            worker["Worker"]
        end
        queue <-->|Torrents<br/>and results| worker
        worker -->|Upload| remote["AllDebrid"]
    end
    local ~~~ server
    style direct fill:#ff7052,color:#141321,stroke:#141321
    style worker fill:#ff7052,color:#141321,stroke:#141321
```

The highlighted component holds the AllDebrid API key and sends the torrent.

- **Local mode** runs everything on one machine without Redis or a worker.
- **Server mode** keeps your AllDebrid API key on a separate worker. Start Redis with persistent storage and `appendonly yes` before running Compose.

## Quick start

You'll need Docker with Docker Compose and an [AllDebrid API key](https://alldebrid.fr/apikeys/). Run these commands from the repository root on the machine that hosts Jackett, Radarr, Sonarr, and Uploader.

1. Create `.env` if it doesn't exist.

   ```sh
   cp -n .env.exemple .env
   ```

2. Configure `.env` for your mode. To use a fixed Jackett API key, set `JACKETT_API_KEY` before the first start.

   | Mode   | `ALLDEBRID_API_KEY` | `REDIS_URL`    |
   | ------ | ------------------- | -------------- |
   | Local  | Your API key        | Leave empty    |
   | Server | Leave empty         | Your Redis URL |

3. Check that Radarr, Sonarr, and Uploader can write to their shared folders. The [Compose file](compose.yaml) mounts `./data` at `/data` in all three containers. Start the services.

   ```sh
   docker compose up -d --build
   ```

4. Open [Jackett](http://localhost:8031) and configure at least one indexer.

5. Run the bootstrap job to configure Radarr and Sonarr.

   ```sh
   docker compose run --rm --build bootstrap
   ```

When you see `Bootstrap completed`, open [Radarr](http://localhost:8032) or [Sonarr](http://localhost:8033). Check that your Jackett indexers appear under **Settings → Indexers**.

If you see `No configured Jackett indexers found`, add an indexer in Jackett and repeat step 5.

<details>
<summary>Server mode only — Start the worker on a second machine</summary>

Run Redis and the worker separately from the included Compose stack. Use one Uploader and one worker per shared data directory. Start Uploader first so it can create the Redis consumer groups.

The worker reads torrents from Redis and sends them to AllDebrid. It only needs outbound connections to both services. It needs no shared filesystem or inbound port.

Create a separate `.env` on the worker machine with two settings.

| Variable            | Value                                                        |
| ------------------- | ------------------------------------------------------------ |
| `REDIS_URL`         | A URL for the same Redis instance, reachable from the worker |
| `ALLDEBRID_API_KEY` | Your [AllDebrid API key](https://alldebrid.fr/apikeys/)      |

For connections over the internet, use `rediss://` with a trusted TLS certificate. Restrict the worker's Redis account to the `yoflix:uploads` and `yoflix:results` streams.

**With Docker**, replace `v1.2.0` with your release tag. The image starts Uploader by default, so set `YOFLIX_SERVICE=worker`.

```sh
docker run --rm --env-file .env -e YOFLIX_SERVICE=worker ghcr.io/yboyer/yoflix:v1.2.0
```

**With Node.js**, use Node.js 26 to match the [Dockerfile](Dockerfile). Place the worker's `.env` in the repository root and run these commands there.

```sh
npm ci
npm run worker
```

</details>

## Technical reference

<details>
<summary>Shared directories and custom deployments</summary>

| Container path    | Purpose                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `/data/torrents`  | Radarr and Sonarr write `.torrent` files here through Torrent Blackhole. Uploader watches this folder. |
| `/data/completed` | Torrent Blackhole watches this folder for completed downloads.                                         |
| `/data/files`     | Radarr and Sonarr use this root folder for the placeholders Yoflix creates.                            |

For a custom deployment, set the service URLs and mount the service configuration files where bootstrap can read the API keys. Set `WEBHOOK_URL` to the Uploader address that Radarr and Sonarr can reach. Compose uses `http://uploader:3000`.

</details>

<details>
<summary>Bootstrap configuration, quality profiles, and custom formats</summary>

Bootstrap runs once per invocation. It waits for Jackett, Radarr, and Sonarr, then reads their API keys from the service configuration when available.

For both Radarr and Sonarr, bootstrap configures the root folder, the Torrent Blackhole download client, and the `Notifier` webhook. It also syncs Torznab indexers from Jackett, quality profiles, and custom formats.

Edit [config.json](services/bootstrap/config/config.json) to change profiles and formats for both services. Bootstrap matches resources by name. It creates missing resources, updates matches, and leaves unrelated resources untouched.

### Quality profiles

Each entry in `qualityProfiles[]` requires `name`, `allowed`, and `cutoff`.

Optional fields include `formatScores`, `upgradeAllowed`, `minFormatScore`, `cutoffFormatScore`, and `minUpgradeFormatScore`.

### Custom formats

Each entry in `customFormats[]` requires `name`, `type`, and `value`. Set `type` to `regex` or `resolution`.

Optional fields include `negate`, `required`, `includeCustomFormatWhenRenaming`, and `specName`.

After changing the configuration or adding Jackett indexers, repeat step 5 of the [quick start](#quick-start).

</details>

<details>
<summary>Server mode — Redis queue and retries</summary>

1. Uploader writes the full `.torrent` file to `yoflix:uploads`.
2. The worker sends the file to AllDebrid and records the result in `yoflix:results`.
3. Uploader waits for the matching webhook, creates the placeholders, then removes the completed queue entries and the original torrent file.

Pending tasks can be retried after one minute. If the worker stops after AllDebrid accepts a torrent but before Redis records the result, a retry can upload the same torrent twice.

</details>

<details>
<summary>Publish a release image</summary>

Run the [Release workflow](.github/workflows/release.yaml) from the GitHub Actions tab on the default branch. When semantic-release creates a GitHub release, the workflow publishes `ghcr.io/yboyer/yoflix` with the release tag.

</details>
