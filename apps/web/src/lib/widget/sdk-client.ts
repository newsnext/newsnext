import { createWidgetMethods, prepareRequest, singleResponse } from "@newsnext/sdk/client/widgets"
import { daemonWidget } from "../daemon"

export const widgets = createWidgetMethods(async (request, options) => {
  const { payload } = prepareRequest(request, options?.timeoutMs)
  return singleResponse(await daemonWidget(payload, options?.signal))
})
