import type { ComponentProps } from "@solidjs/web"
import { Switch as PrimitiveSwitch, SwitchThumb } from "@ui-sdk/solid/switch"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { cn } from "../lib/utils"
import { controlFocusStyle, controlInvalidStyle } from "../lib/control-style"

const switchStyle = tv({ slots: { root: `peer group/switch relative inline-flex shrink-0 cursor-default items-center rounded-full border border-transparent bg-input p-0 outline-none motion-safe:transition-[background-color,border-color,box-shadow,opacity] ${controlFocusStyle} data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 ${controlInvalidStyle} dark:bg-input/80 dark:data-checked:bg-primary`, thumb: "pointer-events-none ms-0 block translate-x-0 rounded-full bg-background ring-0 motion-safe:transition-[translate] data-checked:translate-x-[calc(100%-2px)] dark:bg-foreground dark:data-checked:bg-primary-foreground" }, variants: { size: { default: { root: "h-[18.4px] w-8", thumb: "size-4" }, sm: { root: "h-3.5 w-6", thumb: "size-3" } } }, defaultVariants: { size: "default" } })
export function Switch(props: Omit<ComponentProps<typeof PrimitiveSwitch>, "class"> & {
  class?: string
  size?: "sm" | "default"
}) {
  return (
    <PrimitiveSwitch {...omit(props, "class", "size")} class={switchStyle({ size: props.size }).root({ class: cn(props.class) })}>
      <span data-slot="switch-control" class="absolute inset-0 after:absolute after:-inset-x-3 after:-inset-y-2 flex items-center rounded-[inherit]"><SwitchThumb class={switchStyle({ size: props.size }).thumb()} /></span>
    </PrimitiveSwitch>
  )
}
