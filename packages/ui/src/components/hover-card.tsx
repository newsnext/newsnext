import type { ComponentProps } from "@solidjs/web"
import { HoverCard as PrimitiveHoverCard, HoverCardContent as PrimitiveContent, HoverCardTrigger } from "@ui-sdk/solid/hover-card"
import { omit } from "solid-js"
import { cn } from "../lib/utils"
import { PopupViewport } from "./popup-viewport"
import { popupOffset, popupTransition } from "../lib/popup-style"

export { HoverCardTrigger }

export function HoverCardButton(props: Omit<ComponentProps<typeof HoverCardTrigger>, "render">) {
  return <HoverCardTrigger {...props} render={button => <button {...button} type="button" />} />
}

export function HoverCard(props: ComponentProps<typeof PrimitiveHoverCard>) {
  return <PrimitiveHoverCard delay={300} closeDelay={100} {...props} />
}

export function HoverCardContent(props: Omit<ComponentProps<typeof PrimitiveContent>, "class" | "children"> & {
  children: ComponentProps<"div">["children"]
  class?: string
  viewportClass?: string
  viewportRef?: ComponentProps<"div">["ref"]
}) {
  return (
    <PrimitiveContent
      side="left"
      align="start"
      sideOffset={popupOffset}
      {...omit(props, "class", "children", "viewportClass", "viewportRef")}
      class={cn("group/hover-card pointer-events-auto z-50 m-0 w-72 max-h-96 origin-(--transform-origin) overflow-visible bg-transparent curve-panel text-sm text-foreground popup-elevation outline-none", popupTransition, "data-starting-style:data-[side=bottom]:-translate-y-2 data-starting-style:data-[side=top]:translate-y-2 data-starting-style:data-[side=left]:-translate-x-2 data-starting-style:data-[side=right]:-translate-x-2", props.class)}
    >
      <PopupViewport radius="panel" viewportRef={props.viewportRef} class={cn("flex flex-col gap-2 p-(--inset-reading)", props.viewportClass)}>
        {props.children}
      </PopupViewport>
    </PrimitiveContent>
  )
}
