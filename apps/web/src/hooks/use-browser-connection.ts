import type { BrowserConnection } from "@/lib/source/worker-recovery"
import { useQuery } from "@tanstack/react-query"
import { daemonCall } from "@/lib/daemon"

export function useBrowserConnection(enabled = true) {
  return useQuery({
    queryKey: ["app-connection"],
    queryFn: ({ signal }) => daemonCall<BrowserConnection>("app.connection", {}, signal),
    enabled,
    retry: false,
    staleTime: Infinity,
  })
}
