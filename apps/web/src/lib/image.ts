import { daemonFetch } from "./daemon"

export async function loadProxyImage(src: string, signal: AbortSignal): Promise<Blob> {
  const response = await daemonFetch("/api/image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: src }),
    signal,
  })
  if (!response.ok)
    throw new Error(`Image proxy failed (${response.status})`)
  return response.blob()
}
