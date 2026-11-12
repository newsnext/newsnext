import type { Color } from "@newsnext/sdk/models"
import type { WidgetPreviewMessage } from "@/lib/widget/widget-host"
import { createEffect } from "solid-js"
import { useItemPreview } from "@/components/preview/item-preview-provider"
import { resolveWidgetPreview } from "@/lib/widget/preview-data"
import { isWidgetPreviewMessage } from "@/lib/widget/widget-host"

type LinkTarget = Extract<WidgetPreviewMessage, { action: "enter" }>
export function widgetPreviewRect(iframe: HTMLIFrameElement, rect: LinkTarget["rect"]) {
  const frame = iframe.getBoundingClientRect()
  const scaleX = frame.width / (iframe.clientWidth || frame.width)
  const scaleY = frame.height / (iframe.clientHeight || frame.height)
  const left = Math.max(0, rect.x)
  const top = Math.max(0, rect.y)
  const right = Math.min(iframe.clientWidth || frame.width, rect.x + rect.width)
  const bottom = Math.min(iframe.clientHeight || frame.height, rect.y + rect.height)
  if (right <= left || bottom <= top || !frame.width || !frame.height) return undefined
  return { x: frame.left + left * scaleX, y: frame.top + top * scaleY, width: (right - left) * scaleX, height: (bottom - top) * scaleY }
}
interface PreviewProps {
  iframe?: HTMLIFrameElement
  active: boolean
  queries: Record<string, unknown>
  revision: number
  title: string
  color: Color
}

/** Sandbox adapter only. The app-wide host owns all preview state and surfaces. */
export function WidgetPreviewBridge(props: PreviewProps) {
  const preview = useItemPreview()
  const owner = {}
  createEffect(() => [props.iframe, props.active, props.queries, props.revision] as const, ([iframe, active, queries, revision]) => {
    preview.dismiss(owner)
    if (!iframe || !active) return
    const dismiss = () => preview.dismiss(owner)
    const unregister = preview.registerFrame(iframe, (event) => {
      if (event.source !== iframe.contentWindow || !isWidgetPreviewMessage(event.data)) return
      const message = event.data
      if (message.action === "dismiss") {
        preview.closeHover(owner)
        return
      }
      if (preview.isExpanded(owner)) return
      if (message.action === "leave") {
        preview.leave(owner)
        return
      }
      if (message.action !== "enter") return
      if (message.revision !== revision) {
        preview.closeHover(owner)
        return
      }
      const rect = widgetPreviewRect(iframe, message.rect)
      const record = rect ? resolveWidgetPreview(queries, message, preview.resolve) : undefined
      if (!rect || !record) {
        preview.closeHover(owner)
        return
      }
      preview.hover(owner, { record, identity: { title: [props.title], color: props.color }, source: iframe }, rect)
    })
    iframe.addEventListener("load", dismiss)
    return () => {
      unregister()
      iframe.removeEventListener("load", dismiss)
      dismiss()
    }
  })
  return null
}
