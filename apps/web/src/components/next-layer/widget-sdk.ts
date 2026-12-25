import { subscribeDaemonEvent } from "@/lib/daemon-events"
import { daemonWidget } from "@/lib/daemon"
import { isWidgetSdkControl, isWidgetSdkRequest, sdkErrorFrame } from "@/lib/widget/widget-host"
/** A sandboxed frame owns a pull stream. Picker previews have no placement identity. */
export function bindWidgetSdk(iframe: HTMLIFrameElement, placement: { widgetId: string, liveWidgetId?: string, refresh: () => Promise<unknown> }): () => void {
  const connections = new Set<() => void>()
  const receive = (event: MessageEvent<unknown>): void => {
    if (!iframe.contentWindow || event.source !== iframe.contentWindow || !isWidgetSdkRequest(event.data) || event.ports.length !== 1)
      return
    const channel = event.ports[0]!
    const controller = new AbortController()
    if (connections.size >= 32) {
      channel.postMessage(sdkErrorFrame(new Error("Too many Widget requests")))
      channel.close()
      return
    }
    const close = (): void => {
      controller.abort()
      channel.close()
      connections.delete(close)
    }
    connections.add(close)
    let frames: Promise<unknown[]> | undefined
    let index = 0
    let pulling = false
    const { request } = event.data
    async function loadFrames() {
      const { method, key, value, name, input } = request
      const { widgetId, liveWidgetId } = placement
      if (method === "instance.refresh") {
        await placement.refresh()
        return [null]
      }
      if (typeof method === "string" && method.startsWith("instance.")) {
        // Only the host can supply a placement. A preview starts with empty storage.
        if (!liveWidgetId) {
          if (method === "instance.get") return [null]
          throw new Error("Add this widget to a board to use instance actions or save changes.")
        }
        return daemonWidget({ method, key, value, name, input, widgetId, liveWidgetId }, controller.signal)
      }
      const scoped = method === "widgets.data" || method === "widgets.readSnapshot"
      return daemonWidget(scoped ? { ...request, widgetId, liveWidgetId } : request, controller.signal)
    }
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (!isWidgetSdkControl(event.data) || event.data.type === "cancel") {
        close()
        return
      }
      if (pulling) {
        channel.postMessage(sdkErrorFrame(new Error("A Widget pull is already pending")))
        close()
        return
      }
      pulling = true
      frames ??= loadFrames()
      void frames.then((values) => {
        if (controller.signal.aborted)
          return
        if (index < values.length) {
          channel.postMessage({ version: 1, type: "data", data: values[index++] })
        } else {
          channel.postMessage({ version: 1, type: "end" })
          close()
        }
      }).catch((error) => {
        if (!controller.signal.aborted) {
          channel.postMessage(sdkErrorFrame(error))
          close()
        }
      }).finally(() => {
        pulling = false
      })
    }
    channel.onmessageerror = close
  }
  const unsubscribe = placement.liveWidgetId && subscribeDaemonEvent("widget.storageChanged", ({ liveWidgetId, keys }) => {
    if (liveWidgetId === placement.liveWidgetId)
      iframe.contentWindow?.postMessage({ type: "newsnext.widget.storage", version: 1, keys }, "*")
  })
  window.addEventListener("message", receive)
  return () => {
    if (unsubscribe) unsubscribe()
    window.removeEventListener("message", receive)
    for (const close of connections)
      close()
  }
}
