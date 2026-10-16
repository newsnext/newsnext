import type { AllActionContract } from "@newsnext/sdk/actions"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { createBackgroundClient } from "./background"

const actionService = createBackgroundClient().action

export const actions = createActionsClient<readonly AllActionContract[]>(async (name, input) => {
  const execute = actionService.execute as (
    actionName: string,
    actionInput: unknown,
  ) => Promise<unknown>
  const result = await execute(name, input)
  if (name === "nativeIntegration.getStatus" && result && typeof result === "object") return { ...result, insightServerOrigin: location.origin }
  if (name === "nativeIntegration.getInsights" && Array.isArray(result)) return result.map(entry => ({ ...entry, ...(entry.url ? { url: new URL(new URL(entry.url).pathname, location.origin).href } : {}) }))
  return result
})
