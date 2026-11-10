import type { AllActionContract } from "@newsnext/sdk/actions"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { daemonCall } from "./daemon"

export const actions = createActionsClient<readonly AllActionContract[], { signal?: AbortSignal }>((name, input, options) => daemonCall("app.action", { name, input }, options?.signal))
