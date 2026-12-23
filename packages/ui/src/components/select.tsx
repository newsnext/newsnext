import type { ComponentProps, JSX } from "@solidjs/web"
import { PopupViewport } from "./popup-viewport"
import { cn } from "@newsnext/ui/lib/utils"
import { Select as PrimitiveSelect, SelectContent as PrimitiveContent, SelectItem, SelectItemIndicator, SelectList, SelectTrigger as PrimitiveTrigger, SelectValue as PrimitiveValue } from "@ui-sdk/solid/select"
import { createContext, createMemo, For, omit, useContext } from "solid-js"
import { tv } from "tailwind-variants"
import { popupItemIndicatorStyle, popupItemStyle, popupListStyle, popupListTransition, popupOffset } from "../lib/popup-style"
import { LucideChevronDown, PhCheckIcon } from "./icons"
import { controlFocusStyle, controlInvalidStyle, controlSurfaceStyle, inlineControlHeight, inlineControlStyle } from "../lib/control-style"

interface SelectOption<Value extends string = string> {
  value: Value
  label: JSX.Element
  textValue?: string
  disabled?: boolean
  class?: string
  title?: string
  showIndicator?: boolean
}
type SelectVariant = "default" | "inline"
type SelectItemView = Omit<SelectOption, "textValue"> & { label: string, content: JSX.Element }
const Context = createContext<{
  variant: SelectVariant
  alignItemWithTrigger: boolean
  items: SelectItemView[]
}>({ variant: "default", alignItemWithTrigger: true, items: [] })
const trigger = tv({
  base: `${controlSurfaceStyle} flex w-fit items-center justify-between gap-2 py-1 text-sm whitespace-nowrap ${controlFocusStyle} disabled:cursor-not-allowed disabled:opacity-50 ${controlInvalidStyle} data-placeholder:text-muted-foreground *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4`,
  variants: {
    size: { default: "", sm: "h-(--control-compact)" },
    variant: { default: "enabled:hover:bg-foreground/8 aria-expanded:bg-foreground/8", inline: `${inlineControlStyle} w-full [&_[data-slot=select-value]]:justify-start [&_[data-slot=select-value]]:text-left` },
  },
  defaultVariants: { variant: "default", size: "default" },
})
const optionStyle = tv({
  base: `${popupItemStyle} w-full pr-8 data-highlighted:text-foreground data-highlighted:**:text-foreground`,
  variants: { variant: { default: "", inline: `${inlineControlHeight} min-h-(--control-inline) py-0 pl-1` } },
})

export function Select<Value extends string = string>(props: {
  options: SelectOption<Value>[]
  value?: Value | null
  defaultValue?: Value
  onValueChange?: (value: Value) => void
  children?: JSX.Element
  variant?: SelectVariant
  disabled?: boolean
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  alignItemWithTrigger?: boolean
}) {
  const items = createMemo(() => props.options.map(({ label, textValue, ...option }) => ({
    ...option,
    label: textValue ?? (typeof label === "string" ? label : option.value),
    content: label,
  })))
  const context = {
    get variant() {
      return props.variant ?? "default"
    },
    get alignItemWithTrigger() {
      return props.alignItemWithTrigger ?? true
    },
    get items() {
      return items()
    },
  }
  return (
    <Context value={context}>
      <PrimitiveSelect
        {...omit(props, "options", "variant", "alignItemWithTrigger", "onValueChange")}
        items={items()}
        onValueChange={(next: Value | null) => {
          if (next !== null) props.onValueChange?.(next)
        }}
      />
    </Context>
  )
}
export function SelectTrigger(props: Omit<ComponentProps<typeof PrimitiveTrigger>, "class" | "children"> & {
  size?: "sm" | "default"
  class?: string
  children?: JSX.Element
}) {
  const context = useContext(Context)
  return (
    <PrimitiveTrigger
      {...omit(props, "class", "size", "children")}
      data-size={props.size ?? "default"}
      data-variant={context.variant}
      class={trigger({ variant: context.variant, size: props.size, class: cn(props.class) })}
    >
      {props.children}
      <LucideChevronDown class="pointer-events-none size-4 text-muted-foreground" />
    </PrimitiveTrigger>
  )
}
export function SelectValue(props: ComponentProps<"span"> & {
  placeholder?: string
}) {
  const context = useContext(Context)
  return <PrimitiveValue {...omit(props, "class", "placeholder", "children", "style")} style={props.style || undefined} class={cn("flex flex-1 items-center gap-2 text-left", props.class)}>{state => props.children ?? context.items.find(option => option.value === state.value)?.content ?? props.placeholder}</PrimitiveValue>
}
export function SelectContent(props: Omit<ComponentProps<typeof PrimitiveContent>, "class" | "children"> & { class?: string, listClass?: string }) {
  const context = useContext(Context)
  return (
    <PrimitiveContent side="bottom" align="start" sideOffset={context.alignItemWithTrigger ? 0 : popupOffset} alignItemWithTrigger={context.alignItemWithTrigger} {...omit(props, "class", "listClass")} class={cn(popupListStyle, "isolate min-w-36", !context.alignItemWithTrigger && popupListTransition, props.class)}>
      <PopupViewport>
        <SelectList class={cn("outline-none", props.listClass)}>
          <For each={context.items} keyed={option => option.value}>
            {option => (
              <SelectItem value={option().value} label={option().label} disabled={option().disabled} title={option().title} data-variant={context.variant} class={optionStyle({ variant: context.variant, class: option().class })}>
                <span data-slot="select-item-text" class="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">{typeof option().content === "string" ? <span class="truncate">{option().content}</span> : option().content}</span>
                {option().showIndicator !== false && <SelectItemIndicator class={popupItemIndicatorStyle}><PhCheckIcon /></SelectItemIndicator>}
              </SelectItem>
            )}
          </For>
        </SelectList>
      </PopupViewport>
    </PrimitiveContent>
  )
}
