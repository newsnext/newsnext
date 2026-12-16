import { subscribeDaemonEvent } from "@/lib/daemon-events"
import { daemonWidget } from "@/lib/daemon"
import { isWidgetSdkControl, isWidgetSdkRequest, sdkErrorFrame } from "@/lib/widget/widget-host"
/** The installed, sandboxed iframe owns a pull stream; it never receives the parent's session. */
export function bindWidgetSdk(iframe: HTMLIFrameElement, placement: { widgetId: string, liveWidgetId: string, refresh: () => Promise<unknown> }): () => void {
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
    const { method, key, value, name, input } = event.data.request
    const request = typeof method === "string" && method.startsWith("instance.")
      ? { method, key, value, name, input, widgetId: placement.widgetId, liveWidgetId: placement.liveWidgetId }
      : method === "widgets.data" || method === "widgets.readSnapshot" ? { ...event.data.request, widgetId: placement.widgetId } : event.data.request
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
      frames ??= method === "instance.refresh" ? placement.refresh().then(() => [null]) : daemonWidget(request, controller.signal)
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
  const unsubscribe = subscribeDaemonEvent("widget.storageChanged", ({ liveWidgetId, keys }) => {
    if (liveWidgetId === placement.liveWidgetId)
      iframe.contentWindow?.postMessage({ type: "newsnext.widget.storage", version: 1, keys }, "*")
  })
  window.addEventListener("message", receive)
  return () => {
    unsubscribe()
    window.removeEventListener("message", receive)
    for (const close of connections)
      close()
  }
}
