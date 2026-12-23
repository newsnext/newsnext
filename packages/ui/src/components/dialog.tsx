import type { ComponentProps } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { DialogBackdrop, DialogContent as PrimitiveContent, DialogDescription as PrimitiveDescription, DialogTitle as PrimitiveTitle } from "@ui-sdk/solid/dialog"
import { omit } from "solid-js"
import { SquircleBox } from "./squircle"

export { Dialog, DialogClose, DialogTrigger } from "@ui-sdk/solid/dialog"

const dialogFade = "data-starting-style:transition-none data-closed:pointer-events-none [&:is([data-starting-style],[data-ending-style],[data-closed])]:opacity-0 motion-reduce:transition-none"

function backdropClick() {}

export function DialogContent(props: Omit<ComponentProps<typeof PrimitiveContent>, "class" | "children"> & {
  class?: string
  children?: ComponentProps<"div">["children"]
  overlayClassName?: string
  surfaceClassName?: string
  variant?: "bare" | "default" | "flush"
}) {
  return (
    <>
      {/* A direct click listener keeps Chromium from retargeting edge taps into the dialog.
          The primitive still owns dismissal, including guarded dialogs. */}
      <DialogBackdrop ref={element => element.addEventListener("click", backdropClick)} class={cn("pointer-events-auto fixed inset-0 isolate z-50 m-0 size-full bg-black/75 p-0 transition-opacity duration-150", dialogFade, props.overlayClassName)} />
      <PrimitiveContent {...omit(props, "class", "children", "overlayClassName", "surfaceClassName", "variant")} class={cn("pointer-events-auto fixed inset-auto top-1/2 left-1/2 z-50 m-0 w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 bg-transparent p-0 text-sm text-foreground outline-none sm:max-w-md transition-[opacity,scale] duration-100 [&:is([data-starting-style],[data-ending-style],[data-closed])]:scale-95", dialogFade, props.variant !== "bare" && "curve-shell dialog-elevation", props.class)}>
        {props.variant === "bare"
          ? <div class={cn("relative grid size-full overflow-hidden", props.surfaceClassName)}>{props.children}</div>
          : (
              <SquircleBox
                radius="shell"
                class={cn("relative grid size-full bg-background dialog-surface", props.variant !== "flush" && "isolate p-(--inset-shell) zenith-theme-400/60", props.surfaceClassName)}
              >
                {props.children}
              </SquircleBox>
            )}
      </PrimitiveContent>
    </>
  )
}
export function ContentDialogContent(props: ComponentProps<typeof DialogContent>) {
  return <DialogContent {...omit(props, "class")} class={cn("h-[min(70dvh,640px)] overflow-hidden sm:max-w-2xl", props.class)} />
}
export function DialogHeader(props: ComponentProps<"div">) {
  return <div {...omit(props, "class")} data-slot="dialog-header" class={cn("flex flex-col gap-2", props.class)} />
}
export function DialogFooter(props: ComponentProps<"div">) {
  return <div {...omit(props, "class")} data-slot="dialog-footer" class={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", props.class)} />
}
export function DialogTitle(props: Omit<ComponentProps<typeof PrimitiveTitle>, "class"> & { class?: string }) {
  return <PrimitiveTitle {...omit(props, "class")} class={cn("text-base leading-none font-medium text-foreground", props.class)} />
}
export function DialogDescription(props: Omit<ComponentProps<typeof PrimitiveDescription>, "class"> & { class?: string }) {
  return <PrimitiveDescription {...omit(props, "class")} class={cn("text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground", props.class)} />
}
