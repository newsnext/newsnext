import type { ComponentProps, JSX } from "@solidjs/web"
import { usePopperContext } from "@newsnext/primitives/popper"
import * as Primitive from "@newsnext/primitives/select"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createContext, createMemo, createSignal, omit, useContext } from "solid-js"
import { tv } from "tailwind-variants"
import { createFloatingPresence, FloatingPresenceContext, useFloatingPresence } from "../lib/floating-presence"
import { LucideChevronDown, PhCheckIcon } from "./icons"

export interface SelectOption<Value extends string = string> {
  value: Value
  label: JSX.Element
  textValue?: string
  disabled?: boolean
  class?: string
  title?: string
  showIndicator?: boolean
}
export type SelectVariant = "default" | "inline"
const Context = createContext<{
  variant: SelectVariant
  label?: JSX.Element
  alignItemWithTrigger?: boolean
  recordPointerDown: (event: PointerEvent) => void
}>({ variant: "default", recordPointerDown: () => {} })
const trigger = tv({
  base: "flex w-fit items-center justify-between gap-1.5 rounded-3xl border border-input bg-input/30 px-3 py-2 text-sm whitespace-nowrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 data-placeholder-shown:text-muted-foreground *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  variants: {
    variant: { default: "", inline: "w-full justify-between border-transparent bg-transparent px-2 py-0 text-left leading-none shadow-none hover:bg-background/40 focus-visible:border-input/50 focus-visible:bg-background/60 focus-visible:ring-1 focus-visible:ring-ring/30 [&_[data-slot=select-value]]:justify-start [&_[data-slot=select-value]]:text-left" },
    size: { default: "h-9", sm: "h-8" },
  },
  compoundVariants: [{ variant: "inline", size: ["default", "sm"], class: "h-6" }],
  defaultVariants: { variant: "default", size: "default" },
})
const optionStyle = tv({
  base: "relative flex w-full cursor-default items-center gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-sm outline-none select-none data-highlighted:bg-foreground/5 data-highlighted:text-foreground data-highlighted:**:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  variants: { variant: { default: "min-h-8", inline: "h-6 min-h-6 py-0 pl-1" } },
})
const valueStyle = tv({ base: "flex flex-1 items-center gap-1.5 text-left" })
const contentStyle = tv({ base: "relative isolate z-50 max-h-(--kb-popper-content-available-height) w-(--kb-popper-anchor-width) min-w-36 origin-(--kb-popper-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-xl bg-background/90 p-1 text-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-xl duration-100 data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 dark:bg-background/85 data-expanded:animate-in data-expanded:fade-in-0 data-expanded:zoom-in-95 data-closed:pointer-events-none data-closed:animate-out data-closed:fill-mode-forwards data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none" })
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
  forceMount?: boolean
  onOpenChange?: (open: boolean) => void
  alignItemWithTrigger?: boolean
  placement?: ComponentProps<typeof Primitive.Root>["placement"]
}) {
  const presence = createFloatingPresence(props)
  const [localValue, setLocalValue] = createSignal(() => props.defaultValue)
  const options = createMemo(() => props.options.map(option => ({ ...option, textValue: option.textValue ?? (typeof option.label === "string" ? option.label : option.value) })))
  const selected = createMemo(() => options().find(option => option.value === (props.value === undefined ? localValue() : props.value)) ?? null)
  let openingPointer: { id: number, x: number, y: number } | undefined
  const context = { get variant() {
    return props.variant ?? "default"
  }, get label() {
    return selected()?.label
  }, get alignItemWithTrigger() {
    return props.alignItemWithTrigger ?? true
  }, recordPointerDown(event: PointerEvent) {
    openingPointer = !presence.open() && event.pointerType === "mouse" && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : undefined
  } }
  const anchorRect = createMemo(() => {
    const align = context.alignItemWithTrigger
    return (anchor: HTMLElement | undefined) => {
      const rect = anchor?.getBoundingClientRect()
      return rect && align ? { x: rect.x, y: rect.y, width: rect.width, height: 0 } : rect
    }
  })
  return (
    <Context value={context}>
      <FloatingPresenceContext value={presence}>
        <Primitive.Root
          placement={props.placement ?? "bottom-start"}
          gutter={context.alignItemWithTrigger ? 0 : 6}
          getAnchorRect={anchorRect()}
          open={presence.open()}
          onOpenChange={(open) => {
            if (!open)
              openingPointer = undefined
            presence.changeOpen(open)
          }}
          forceMount={presence.present()}
          options={options()}
          optionValue="value"
          optionTextValue="textValue"
          optionDisabled="disabled"
          value={selected()}
          onChange={(option) => {
            if (option) {
              if (props.value === undefined)
                setLocalValue(() => option.value)
              props.onValueChange?.(option.value)
            }
          }}
          disabled={props.disabled}
          itemComponent={item => (
            <Primitive.Item
              item={item.item}
              title={item.item.rawValue.title}
              data-slot="select-item"
              data-variant={context.variant}
              class={optionStyle({ variant: context.variant, class: item.item.rawValue.class })}
              onPointerDown={() => {
                openingPointer = undefined
              }}
              onPointerUp={(event) => {
                const origin = openingPointer
                openingPointer = undefined
                // Opening can place an option under the stationary pointer.
                // Only a deliberate drag or a new item press may select it.
                if (origin?.id === event.pointerId && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 10)
                  event.preventDefault()
              }}
            >
              <Primitive.ItemLabel data-slot="select-item-text" class="flex flex-1 shrink-0 items-center gap-2 whitespace-nowrap">{item.item.rawValue.label}</Primitive.ItemLabel>
              {item.item.rawValue.showIndicator !== false && <Primitive.ItemIndicator class="pointer-events-none absolute right-2 flex size-4 items-center justify-center text-theme-600 dark:text-theme-300"><PhCheckIcon /></Primitive.ItemIndicator>}
            </Primitive.Item>
          )}
        >
          {props.children}
        </Primitive.Root>
      </FloatingPresenceContext>
    </Context>
  )
}
export function SelectTrigger(props: Primitive.SelectTriggerProps<"button"> & ComponentProps<"button"> & {
  size?: "sm" | "default"
}) {
  const context = useContext(Context)
  return (
    <Primitive.Trigger
      {...omit(props, "class", "size", "children", "onPointerDown")}
      onPointerDown={(event) => {
        const handler = props.onPointerDown
        if (typeof handler === "function")
          handler(event)
        else if (handler)
          handler[0](handler[1], event)
        context.recordPointerDown(event)
      }}
      data-slot="select-trigger"
      data-size={props.size ?? "default"}
      data-variant={context.variant}
      class={trigger({ variant: context.variant, size: props.size, class: cn(props.class) })}
    >
      {props.children}
      <Primitive.Icon><LucideChevronDown class="pointer-events-none size-4 text-muted-foreground" /></Primitive.Icon>
    </Primitive.Trigger>
  )
}
export function SelectValue(props: ComponentProps<"span"> & {
  placeholder?: string
}) {
  const context = useContext(Context)
  return <span {...omit(props, "class", "placeholder", "children")} data-slot="select-value" class={valueStyle({ class: cn(props.class) })}>{props.children ?? context.label ?? props.placeholder}</span>
}
export function SelectContent(props: Primitive.SelectContentProps<"div"> & ComponentProps<"div"> & { listClass?: string }) {
  const popper = usePopperContext()
  const context = useContext(Context)
  const presence = useFloatingPresence()
  const scrollRef = useOverlayScrollbars<HTMLDivElement>()
  return <Primitive.Portal><Primitive.Content {...omit(props, "class", "children", "ref", "listClass")} ref={[scrollRef, presence?.contentRef, props.ref]} inert={presence?.open() === false} aria-hidden={presence?.open() === false ? "true" : props["aria-hidden"]} data-slot="select-content" data-side={popper.currentPlacement().split("-")[0]} class={contentStyle({ class: cn(context.alignItemWithTrigger && "animate-none", props.class) })}><Primitive.Listbox class={cn("outline-none", props.listClass)} /></Primitive.Content></Primitive.Portal>
}
