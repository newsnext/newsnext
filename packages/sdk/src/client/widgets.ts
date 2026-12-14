import type { CallOptions, WidgetDataQuery, WidgetDataResult, WidgetSnapshotResult } from "./types.js"

export { prepareRequest, singleResponse } from "./protocol.js"

export function createWidgetMethods(call: <T>(request: object, options?: CallOptions) => Promise<T>) {
  return {
    /** Read the latest matching Widget snapshot without computing new data. */
    readSnapshot: (query: Omit<WidgetDataQuery, "trigger">, options?: CallOptions): Promise<WidgetSnapshotResult> => call({
      method: "widgets.readSnapshot",
      ...query,
    }, options),
    /** Run Widget data manually, or request visible refresh with bounded result reuse. */
    data: (query: WidgetDataQuery, options?: CallOptions): Promise<WidgetDataResult> => call({
      method: "widgets.data",
      ...query,
    }, options),
  }
}
