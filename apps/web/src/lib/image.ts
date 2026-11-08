import type { ImageProxyResult } from "@newsnext/ui/hooks/use-proxied-image"
import { daemonFetch } from "./daemon"

export async function loadProxyImage(src: string, signal: AbortSignal, feedId?: string): Promise<ImageProxyResult> {
  const response = await daemonFetch("/api/image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: src, feedId }),
    signal,
  })
  if (!response.ok)
    throw new Error(`Image proxy failed (${response.status})`)
  const transport = response.headers.get("X-NewsNext-Image-Transport")
  if (transport !== "daemon" && transport !== "browser")
    throw new Error("Invalid image proxy transport")
  return { blob: await response.blob(), browserDependent: transport === "browser" }
}
