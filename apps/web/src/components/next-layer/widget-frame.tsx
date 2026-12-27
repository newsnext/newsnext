import type { Color } from "@newsnext/sdk/models"
import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import type { LocalWidgetManifest } from "./catalog/widget-manifest"
import type { LiveWidgetLayout } from "@/lib/board"
import { isEqual } from "es-toolkit"
import { createEffect, createMemo, createSignal, deep, For, onSettled, untrack } from "solid-js"
import { isWidgetReady, isWidgetSize, isWidgetStatus } from "@/lib/widget/widget-host"
import { WidgetPreviewBridge } from "./widget-preview-bridge"
import { bindWidgetSdk } from "./widget-sdk"

interface WidgetFrameProps {
  widget: LocalWidgetManifest
  liveWidgetId?: string
  layout: LiveWidgetLayout
  params: Record<string, unknown>
  active: boolean
  title: string
  color: Color
  data?: WidgetDataResult
  error?: string
  loading: boolean
  onTiming?: (load: number, render: number) => void
  onStatus: (message: string | undefined) => void
  onRefresh: () => Promise<unknown>
}

export function WidgetFrame(props: WidgetFrameProps) {
  const mounted = createMemo<boolean>(previous => Boolean(previous || props.active))
  return (
    <div class="size-full overflow-y-auto p-(--inset-reading)">
      <For each={mounted() ? [`${props.widget.url}:${props.widget.viewRevision}`] : []}>
        {() => <WidgetDocument {...props} />}
      </For>
    </div>
  )
}

// The frame, message handlers and SDK share the lifetime of one view revision.
function WidgetDocument(props: WidgetFrameProps) {
  let iframe!: HTMLIFrameElement
  let ready = false
  const timing = untrack(() => props.onTiming)
  const start = timing ? performance.now() : 0
  let readyAt: number | undefined
  const [height, setHeight] = createSignal<number>()
  const message = createMemo(() => {
    const data = props.widget.hasData ? deep(props.data) : undefined
    const error = props.error
    const status = error ? "error" : props.loading ? "loading" : "ready"
    return {
      ...data,
      ...(error ? { error } : undefined),
      status,
      stale: status !== "ready",
      params: deep(props.params),
      on: deep(props.widget.on),
      active: props.active,
      type: "newsnext.widget.data",
      version: 1,
      widgetId: props.widget.id,
      liveWidgetId: props.liveWidgetId,
      layout: deep(props.layout),
    }
  }, { equals: isEqual })
  const queries = createMemo(() => {
    const data = message().data
    return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {}
  })
  const postTheme = () => iframe.contentWindow?.postMessage({
    type: "newsnext.widget.theme",
    version: 1,
    theme: untrack(() => props.color),
  }, "*")
  createEffect(() => props.color, () => {
    if (ready) postTheme()
  })
  createEffect(message, (payload) => {
    if (ready) iframe.contentWindow?.postMessage(payload, "*")
  })
  onSettled(() => {
    const unbind = bindWidgetSdk(iframe, {
      widgetId: props.widget.id,
      liveWidgetId: props.liveWidgetId,
      refresh: async () => {
        if (props.widget.hasData) await props.onRefresh()
      },
    })
    const receive = (event: MessageEvent<unknown>) => {
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return
      const data = event.data
      if (isWidgetStatus(data)) props.onStatus(data.message ?? undefined)
      else if (isWidgetSize(data)) {
        setHeight(data.height)
        if (timing && readyAt !== undefined) {
          timing(readyAt - start, performance.now() - readyAt)
          readyAt = undefined
        }
      } else if (isWidgetReady(data)) {
        if (timing) readyAt = performance.now()
        ready = true
        props.onStatus(undefined)
        postTheme()
        iframe.contentWindow.postMessage(untrack(message), "*")
      }
    }
    window.addEventListener("message", receive)
    return () => {
      unbind()
      window.removeEventListener("message", receive)
    }
  })
  return (
    <>
      <iframe
        ref={iframe}
        class="relative m-0 block w-full border-0 bg-transparent"
        style={{ height: height() ? `${height()}px` : "100%" }}
        referrerpolicy="no-referrer"
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        src={props.widget.url}
        title={props.title}
      />
      {props.liveWidgetId && <WidgetPreviewBridge iframe={iframe} active={props.active} queries={queries()} revision={message().refreshedAt ?? 0} />}
    </>
  )
}
