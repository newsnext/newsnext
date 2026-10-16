import { fetchInsightFrames } from "@/lib/sdk"
import { isWidgetSdkControl, isWidgetSdkRequest, sdkErrorFrame } from "@/lib/widget-host"
/** The installed, sandboxed iframe owns a pull stream; it never receives the parent's session. */
export function bindWidgetSdk(iframe: HTMLIFrameElement): () => void {
  const connections = new Set<() => void>()
  const receive = (event: MessageEvent<unknown>): void => {
    if (event.source !== iframe.contentWindow || !isWidgetSdkRequest(event.data) || event.ports.length !== 1)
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
    const request = event.data.request
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!isWidgetSdkControl(data) || data.type === "cancel") {
        close()
        return
      }
      if (pulling) {
        channel.postMessage(sdkErrorFrame(new Error("A Widget pull is already pending")))
        close()
        return
      }
      pulling = true
      frames ??= fetchInsightFrames(JSON.stringify(request), controller.signal)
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
  window.addEventListener("message", receive)
  return () => {
    window.removeEventListener("message", receive)
    for (const close of connections)
      close()
  }
}
