import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import { daemonCall } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"

export function useBrowserConnection() {
  return displayQuery(() => ({
    queryKey: ["app-connection"],
    queryFn: ({ signal }) => daemonCall<BrowserConnectionsStatus>("app.connection", {}, { signal }),
    retry: false,
    staleTime: Infinity,
  }))
}
