import type { Accessor } from "solid-js"
import { BROWSER_IDENTITY_META_NAME } from "@newsnext/application/browser-identity"
import { useQuery } from "@tanstack/solid-query"
import { daemonCall } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop/index"
import { displayQuery } from "@/lib/display-query"

export async function identifyCurrentBrowser(signal: AbortSignal): Promise<string | null> {
  const marker = document.createElement("meta")
  marker.name = BROWSER_IDENTITY_META_NAME
  marker.content = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("")
  document.head.append(marker)
  try {
    return await daemonCall<string | null>("app.identifyBrowser", { origin: location.origin, challenge: marker.content }, signal)
  } finally {
    marker.remove()
  }
}

export function useCurrentBrowser(connectedIds: Accessor<string[]>) {
  return displayQuery(useQuery(() => ({
    queryKey: ["current-browser", location.origin, connectedIds()],
    queryFn: context => identifyCurrentBrowser(context.signal),
    enabled: !isDesktop() && connectedIds().length > 0,
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  })))
}
