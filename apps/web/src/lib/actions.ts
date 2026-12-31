import type { ActionName, AllActionContract } from "@newsnext/sdk/actions"
import type { DaemonCallOptions } from "./daemon"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { daemonCall } from "./daemon"

export const actions = createActionsClient<readonly AllActionContract[], DaemonCallOptions>((name, input, options) =>
  daemonCall(name as ActionName, input, options))
