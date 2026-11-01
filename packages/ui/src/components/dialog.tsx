import type { ComponentProps } from "@solidjs/web"
import type { SquircleRadius } from "./squircle"
import * as Primitive from "@newsnext/primitives/dialog"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { createFloatingPresence, FloatingPresenceContext, useFloatingPresence } from "../lib/floating-presence"
import { SquircleBox } from "./squircle"

const overlay = tv({ base: "fixed inset-0 isolate z-50 bg-black/75 transition-opacity duration-150 data-expanded:animate-in data-expanded:fade-in-0 data-closed:pointer-events-none data-closed:animate-out data-closed:fill-mode-forwards data-closed:fade-out-0 motion-reduce:animate-none" })
const content = tv({ base: "fixed top-1/2 left-1/2 z-50 w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 text-sm text-foreground outline-none sm:max-w-md duration-100 data-expanded:animate-in data-expanded:fade-in-0 data-expanded:zoom-in-95 data-closed:pointer-events-none data-closed:animate-out data-closed:fill-mode-forwards data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none" })
export function Dialog(props: ComponentProps<typeof Primitive.Root>) {
  const presence = createFloatingPresence(props)
  return <FloatingPresenceContext value={presence}><Primitive.Root {...omit(props, "open", "defaultOpen", "forceMount", "onOpenChange")} open={presence.open()} onOpenChange={presence.changeOpen} forceMount={presence.present()} /></FloatingPresenceContext>
}
export const DialogTrigger = Primitive.Trigger
export const DialogPortal = Primitive.Portal
export const DialogClose = Primitive.CloseButton
export function DialogOverlay(props: ComponentProps<typeof Primitive.Overlay>) {
  const presence = useFloatingPresence()
  return <Primitive.Overlay {...omit(props, "class", "ref")} ref={[presence?.overlayRef, props.ref]} data-slot="dialog-overlay" class={overlay({ class: cn(props.class) })} />
}
export function DialogContent(props: ComponentProps<typeof Primitive.Content> & {
  radius?: SquircleRadius | number
  nativeCorners?: boolean
  overlayClassName?: string
  surfaceClassName?: string
  variant?: "bare" | "default"
}) {
  const presence = useFloatingPresence()
  return (
    <Primitive.Portal>
      <DialogOverlay class={props.overlayClassName} />
      <Primitive.Content {...omit(props, "class", "children", "radius", "nativeCorners", "overlayClassName", "surfaceClassName", "variant", "ref")} ref={[presence?.contentRef, props.ref]} inert={presence?.open() === false} aria-hidden={presence?.open() === false ? "true" : props["aria-hidden"]} data-slot="dialog-content" class={content({ class: cn(props.class) })}><SquircleBox nativeCorners={props.nativeCorners} radius={props.radius ?? "3xl"} variant={props.variant === "bare" ? "default" : "modal-shell"} data-dialog-variant={props.variant ?? "default"} class={tv({ base: "relative grid size-full" })({ class: props.surfaceClassName })}>{props.children}</SquircleBox></Primitive.Content>
    </Primitive.Portal>
  )
}
export function ContentDialogContent(props: ComponentProps<typeof DialogContent>) {
  return <DialogContent {...omit(props, "class")} class={tv({ base: "h-[min(70dvh,640px)] overflow-hidden sm:max-w-2xl" })({ class: cn(props.class) })} />
}
export function DialogHeader(props: ComponentProps<"div">) {
  return <div {...omit(props, "class")} data-slot="dialog-header" class={tv({ base: "flex flex-col gap-2" })({ class: cn(props.class) })} />
}
export function DialogFooter(props: ComponentProps<"div">) {
  return <div {...omit(props, "class")} data-slot="dialog-footer" class={tv({ base: "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end" })({ class: cn(props.class) })} />
}
export function DialogTitle(props: Primitive.DialogTitleProps<"h2"> & ComponentProps<"h2">) {
  return <Primitive.Title {...omit(props, "class")} data-slot="dialog-title" class={tv({ base: "text-base leading-none font-medium text-foreground" })({ class: cn(props.class) })} />
}
export function DialogDescription(props: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description {...omit(props, "class")} data-slot="dialog-description" class={tv({ base: "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground" })({ class: cn(props.class) })} />
}
