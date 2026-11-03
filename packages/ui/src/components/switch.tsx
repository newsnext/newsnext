import type { ComponentProps } from "@solidjs/web"
import * as Primitive from "@newsnext/primitives/switch"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { cn } from "../lib/utils"

const switchStyle = tv({ slots: { root: "peer group/switch relative inline-flex shrink-0 cursor-default items-center rounded-full border border-transparent bg-input outline-none transition-all has-[:focus-visible]:border-ring has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 dark:bg-input/80 dark:data-checked:bg-primary", thumb: "pointer-events-none block translate-x-0 rounded-full bg-background ring-0 transition-transform data-checked:translate-x-[calc(100%-2px)] dark:bg-foreground dark:data-checked:bg-primary-foreground" }, variants: { size: { default: { root: "h-[18.4px] w-8", thumb: "size-4" }, sm: { root: "h-3.5 w-6", thumb: "size-3" } } }, defaultVariants: { size: "default" } })
export function Switch(props: Omit<ComponentProps<typeof Primitive.Root>, "onChange"> & {
  onCheckedChange?: (checked: boolean) => void
  size?: "sm" | "default"
}) {
  return (
    <Primitive.Root {...omit(props, "class", "size", "onCheckedChange", "aria-label", "aria-labelledby")} onChange={props.onCheckedChange} data-slot="switch" class={switchStyle({ size: props.size }).root({ class: cn(props.class) })}>
      <Primitive.Input aria-label={props["aria-label"]} aria-labelledby={props["aria-labelledby"]} />
      <Primitive.Control data-slot="switch-control" class="absolute inset-0 after:absolute after:-inset-x-3 after:-inset-y-2 flex items-center rounded-[inherit]"><Primitive.Thumb data-slot="switch-thumb" class={switchStyle({ size: props.size }).thumb()} /></Primitive.Control>
    </Primitive.Root>
  )
}
