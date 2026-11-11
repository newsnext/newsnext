import type { ComponentProps } from "@solidjs/web"
import * as Primitive from "@newsnext/primitives/hover-card"
import { usePopperContext } from "@newsnext/primitives/popper"
import { omit } from "solid-js"
import { createFloatingPresence, FloatingPresenceContext, useFloatingPresence } from "../lib/floating-presence"
import { cn } from "../lib/utils"

export function HoverCard(props: ComponentProps<typeof Primitive.Root>) {
  const presence = createFloatingPresence(props)
  return <FloatingPresenceContext value={presence}><Primitive.Root openDelay={300} closeDelay={100} placement="left-start" gutter={4} {...omit(props, "open", "defaultOpen", "forceMount", "onOpenChange")} open={presence.open()} onOpenChange={presence.changeOpen} forceMount={presence.present()} /></FloatingPresenceContext>
}
export const HoverCardTrigger = Primitive.Trigger

export function HoverCardContent(props: Primitive.HoverCardContentProps<"div"> & ComponentProps<"div">) {
  const popper = usePopperContext()
  const presence = useFloatingPresence()
  return <Primitive.Portal><Primitive.Content {...omit(props, "class", "ref")} ref={[presence?.contentRef, props.ref]} inert={presence?.open() === false} aria-hidden={presence?.open() === false ? "true" : props["aria-hidden"]} data-side={popper.currentPlacement().split("-")[0]} data-slot="hover-card-content" class={cn("z-50 flex w-72 max-h-96 origin-(--kb-hovercard-content-transform-origin) flex-col gap-2 overflow-y-auto rounded-2xl bg-background p-4 text-sm text-foreground shadow-2xl ring-1 ring-foreground/5 outline-none duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-expanded:animate-in data-expanded:fade-in-0 data-expanded:zoom-in-95 data-closed:pointer-events-none data-closed:animate-out data-closed:fill-mode-forwards data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none", props.class)} /></Primitive.Portal>
}

export { type HoverCardContextValue, useHoverCardContext } from "@newsnext/primitives/hover-card"
