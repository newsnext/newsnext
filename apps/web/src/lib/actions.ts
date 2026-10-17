import type { AllActionContract } from "@newsnext/sdk/actions"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { daemonCall } from "./daemon"

export const actions = createActionsClient<readonly AllActionContract[]>(async (name, input) => {
  const result = await daemonCall("app.action", { name, input })
  if (name === "nativeIntegration.getStatus" && result && typeof result === "object") return { ...result, insightServerOrigin: location.origin }
  if (name === "nativeIntegration.getInsights" && Array.isArray(result)) return result.map(entry => ({ ...entry, ...(entry.url ? { url: new URL(new URL(entry.url).pathname, location.origin).href } : {}) }))
  return result
})
