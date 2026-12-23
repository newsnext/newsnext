import type { ComponentProps, JSX } from "@solidjs/web"
import { overlayScrollbarsRef } from "../hooks/use-overlay-scrollbars"
import { cn } from "../lib/utils"
import { SquircleBox } from "./squircle"

// The positioned popup owns its shadow and available height. Only this inner
// viewport clips and scrolls, including when keyboard navigation reveals an item.
export function PopupViewport(props: {
  children: JSX.Element
  radius?: "panel" | "popup"
  class?: string
  viewportRef?: ComponentProps<"div">["ref"]
}) {
  const scrollRef = overlayScrollbarsRef()
  return (
    <SquircleBox
      ref={[scrollRef, props.viewportRef]}
      data-slot="popup-viewport"
      radius={props.radius ?? "popup"}
      class={cn("max-h-[inherit] overflow-x-hidden overflow-y-auto bg-background p-(--inset-popup) popup-highlight", props.class)}
    >
      {props.children}
    </SquircleBox>
  )
}
