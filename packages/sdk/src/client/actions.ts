import type { ActionInput, ActionResult } from "../actions/index.js"

// Shared Action contracts describe business operations; browser capabilities are resolved during execution.
export type { ActionDescriptor, ActionOrigin, ActionInput, ActionName, ActionResult, AllActionName } from "../actions/index.js"

type OptionalDebug<Input> = Input extends object ? Omit<Input, "debug"> & { debug?: boolean } : never
export type RunInput = OptionalDebug<ActionInput<"developer.runFeed">>
export type RunResult = ActionResult<"developer.runFeed">
