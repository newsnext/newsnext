import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import { useQuery } from "@tanstack/react-query"
import { daemonCall } from "@/lib/daemon"

export function useBrowserConnection() {
  return useQuery({
    queryKey: ["app-connection"],
    queryFn: ({ signal }) => daemonCall<BrowserConnectionsStatus>("app.connection", {}, signal),
    retry: false,
    staleTime: Infinity,
  })
}
