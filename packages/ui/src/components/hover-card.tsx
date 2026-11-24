import type { ComponentProps } from "@solidjs/web"
import { HoverCard as PrimitiveHoverCard, HoverCardContent as PrimitiveContent, HoverCardTrigger } from "@ui-sdk/solid/hover-card"
import { omit } from "solid-js"
import { cn } from "../lib/utils"
import { popupTransition } from "../lib/popup-style"

export { HoverCardTrigger }

export function HoverCardButton(props: Omit<ComponentProps<typeof HoverCardTrigger>, "render">) {
  return <HoverCardTrigger {...props} render={button => <button {...button} type="button" />} />
}

export function HoverCard(props: ComponentProps<typeof PrimitiveHoverCard>) {
  return <PrimitiveHoverCard delay={300} closeDelay={100} {...props} />
}

export function HoverCardContent(props: Omit<ComponentProps<typeof PrimitiveContent>, "class"> & { class?: string }) {
  return <PrimitiveContent side="left" align="start" sideOffset={4} {...omit(props, "class")} class={cn("pointer-events-auto z-50 m-0 flex w-72 max-h-96 origin-(--transform-origin) flex-col gap-2 overflow-y-auto rounded-2xl bg-background p-4 text-sm text-foreground shadow-2xl ring-1 ring-foreground/5 outline-none", popupTransition, "data-starting-style:data-[side=bottom]:-translate-y-2 data-starting-style:data-[side=top]:translate-y-2 data-starting-style:data-[side=left]:translate-x-2 data-starting-style:data-[side=right]:-translate-x-2", props.class)} />
}
