import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import { daemonCall } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"

export function useBrowserConnection() {
  return displayQuery(() => ({
    queryKey: ["app-connection"],
    queryFn: queryContext => daemonCall<BrowserConnectionsStatus>("app.connection", {}, queryContext.signal),
    retry: false,
    staleTime: Infinity,
  }))
}
