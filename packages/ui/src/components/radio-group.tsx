import type { ComponentProps, JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { Radio, RadioGroup as PrimitiveRadioGroup, RadioIndicator } from "@ui-sdk/solid/radio"
import { createContext, omit, useContext } from "solid-js"
import { tv } from "tailwind-variants"
import { PillGroupIndicator, pillGroupItemClassName } from "./pill-group"

type RadioGroupVariant = "default" | "segmented" | "icon"
const Context = createContext<{
  variant: RadioGroupVariant
}>({ variant: "default" })
const group = tv({ variants: { variant: { default: "grid w-full gap-3", segmented: "island-pill relative isolate flex w-fit items-center gap-1 p-1 text-xs leading-[18px] text-inherit", icon: "grid w-full gap-3" } } })
const item = tv({ base: "relative inline-flex shrink-0 cursor-default items-center justify-center outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:pointer-events-none data-disabled:opacity-50", variants: { variant: { default: "group/radio-group-item peer aspect-square size-4 rounded-full border border-input after:absolute after:-inset-x-3 after:-inset-y-2 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary", segmented: "", icon: "rounded-full" } } })
export function RadioGroup<Value extends string = string>(props: Omit<ComponentProps<typeof PrimitiveRadioGroup<Value>>, "class" | "onValueChange"> & {
  class?: string
  variant?: RadioGroupVariant
  onValueChange?: (value: Value) => void
}) {
  const context = { get variant() {
    return props.variant ?? "default"
  } }
  return (
    <Context value={context}>
      <PrimitiveRadioGroup
        {...omit(props, "class", "variant", "onValueChange", "children")}
        data-variant={props.variant ?? "default"}
        onValueChange={(value) => {
          if (value !== null) props.onValueChange?.(value)
        }}
        class={group({ variant: props.variant ?? "default", class: cn(props.class) })}
      >
        {context.variant === "segmented" && <PillGroupIndicator />}
        {props.children}
      </PrimitiveRadioGroup>
    </Context>
  )
}
export function RadioGroupItem(props: Omit<ComponentProps<typeof Radio>, "class" | "children"> & { class?: string, children?: JSX.Element }) {
  const context = useContext(Context)
  return (
    <Radio {...omit(props, "class", "children")} data-variant={context.variant} class={item({ variant: context.variant, class: cn(context.variant === "segmented" && pillGroupItemClassName(), props.class) })}>
      {context.variant === "default"
        ? <span class="absolute inset-0 flex items-center justify-center rounded-[inherit]"><RadioIndicator class="size-2 rounded-full bg-primary-foreground" /></span>
        : <span class="pointer-events-none relative z-10 contents">{props.children}</span>}
    </Radio>
  )
}
