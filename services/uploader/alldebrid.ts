type UploadResponse = {
  status?: string
  error?: { code?: string }
  data?: { files?: { error?: { code?: string } }[] }
}

export async function sendToAlldebrid(torrent: Buffer, filename: string, apiKey: string) {
  const form = new FormData()
  form.append('files[]', new Blob([new Uint8Array(torrent)]), filename)

  const query = new URLSearchParams({ agent: 'TorrentLoader' })
  const response = await fetch(`https://api.alldebrid.com/v4/magnet/upload/file?${query}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(30_000),
  })
  const result = (await response.json()) as UploadResponse
  const file = result.data?.files?.[0]
  if (!response.ok || result.status !== 'success' || !file || file.error) {
    const reason = result.error?.code ?? file?.error?.code ?? `HTTP ${response.status}`
    throw new Error(`Failed to send torrent to Alldebrid: ${reason}`)
  }
}
