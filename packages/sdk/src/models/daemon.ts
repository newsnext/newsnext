export type { LongTaskProgress } from "../native-protocol.js"

/** Status of the daemon serving the Web application. */
export interface DaemonStatus {
  ready: boolean
  daemonVersion?: string
  capabilities: string[]
  state: "connected" | "serviceNotRunning"
  insightServerOrigin?: string
}
