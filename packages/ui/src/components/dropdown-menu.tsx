import type { ComponentProps } from "@solidjs/web"
import * as Menu from "@newsnext/primitives/dropdown-menu"
import { usePopperContext } from "@newsnext/primitives/popper"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { createFloatingPresence, FloatingPresenceContext, useFloatingPresence } from "../lib/floating-presence"
import { cn } from "../lib/utils"
import { LucideChevronRight, PhCheckIcon } from "./icons"

export function DropdownMenu(props: ComponentProps<typeof Menu.Root>) {
  const presence = createFloatingPresence(props)
  return <FloatingPresenceContext value={presence}><Menu.Root placement="bottom-start" gutter={6} {...omit(props, "open", "defaultOpen", "forceMount", "onOpenChange")} open={presence.open()} onOpenChange={presence.changeOpen} forceMount={presence.present()} /></FloatingPresenceContext>
}
export const DropdownMenuPortal = Menu.Portal
export const DropdownMenuTrigger = Menu.Trigger
const contentStyle = tv({ base: "z-50 max-h-(--kb-popper-content-available-height) w-(--kb-popper-anchor-width) min-w-40 origin-(--kb-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-xl bg-background/90 p-1 text-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-xl outline-none duration-100 data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 dark:bg-background/85 data-expanded:animate-in data-expanded:fade-in-0 data-expanded:zoom-in-95 data-closed:pointer-events-none data-closed:animate-out data-closed:fill-mode-forwards data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none" })
export function DropdownMenuContent(props: Menu.DropdownMenuContentProps<"div"> & ComponentProps<"div">) {
  const popper = usePopperContext()
  const presence = useFloatingPresence()
  const scrollRef = useOverlayScrollbars<HTMLDivElement>()
  return <Menu.Portal><Menu.Content {...omit(props, "class", "ref")} ref={[scrollRef, presence?.contentRef, props.ref]} inert={presence?.open() === false} aria-hidden={presence?.open() === false ? "true" : props["aria-hidden"]} data-side={popper.currentPlacement().split("-")[0]} data-slot="dropdown-menu-content" class={contentStyle({ class: cn(props.class) })} /></Menu.Portal>
}
export const DropdownMenuGroup = Menu.Group
const labelStyle = tv({ base: "px-2.5 py-1.5 text-xs text-muted-foreground", variants: { inset: { true: "pl-9.5" } } })
export function DropdownMenuLabel(props: ComponentProps<typeof Menu.GroupLabel> & {
  inset?: boolean
}) {
  return <Menu.GroupLabel {...omit(props, "class", "inset")} data-slot="dropdown-menu-label" class={labelStyle({ inset: props.inset, class: cn(props.class) })} />
}
const itemStyle = tv({ base: "group/dropdown-menu-item relative flex min-h-8 cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-foreground/5 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4", variants: { inset: { true: "pl-9.5" }, variant: { default: "text-foreground [&_svg]:text-muted-foreground data-highlighted:**:text-foreground", destructive: "text-destructive [&_svg]:text-destructive data-highlighted:bg-destructive/10 dark:data-highlighted:bg-destructive/20" } }, defaultVariants: { variant: "default" } })
const selectionIndicatorStyle = tv({ base: "pointer-events-none absolute right-2 flex size-4 items-center justify-center text-theme-600 dark:text-theme-300" })
interface ItemStyleProps {
  inset?: boolean
  variant?: "default" | "destructive"
}
export function DropdownMenuItem(props: ComponentProps<typeof Menu.Item> & ItemStyleProps) {
  return <Menu.Item {...omit(props, "class", "inset", "variant")} data-slot="dropdown-menu-item" class={itemStyle({ inset: props.inset, variant: props.variant, class: cn(props.class) })} />
}
export function DropdownMenuSub(props: ComponentProps<typeof Menu.Sub>) {
  const presence = createFloatingPresence(props)
  return <FloatingPresenceContext value={presence}><Menu.Sub gutter={0} shift={-3} {...omit(props, "open", "defaultOpen", "forceMount", "onOpenChange")} open={presence.open()} onOpenChange={presence.changeOpen} forceMount={presence.present()} /></FloatingPresenceContext>
}
export function DropdownMenuSubTrigger(props: ComponentProps<typeof Menu.SubTrigger> & ItemStyleProps) {
  return (
    <Menu.SubTrigger {...omit(props, "class", "inset", "variant", "children")} data-slot="dropdown-menu-sub-trigger" class={itemStyle({ inset: props.inset, variant: props.variant, class: cn("data-expanded:bg-foreground/5", props.class) })}>
      {props.children}
      <LucideChevronRight class="ml-auto size-4" />
    </Menu.SubTrigger>
  )
}
export function DropdownMenuSubContent(props: Menu.DropdownMenuSubContentProps<"div"> & ComponentProps<"div">) {
  const popper = usePopperContext()
  const presence = useFloatingPresence()
  const scrollRef = useOverlayScrollbars<HTMLDivElement>()
  return <Menu.Portal><Menu.SubContent {...omit(props, "class", "ref")} ref={[scrollRef, presence?.contentRef, props.ref]} inert={presence?.open() === false} aria-hidden={presence?.open() === false ? "true" : props["aria-hidden"]} data-side={popper.currentPlacement().split("-")[0]} data-slot="dropdown-menu-sub-content" class={contentStyle({ class: cn("w-auto min-w-36", props.class) })} /></Menu.Portal>
}
export function DropdownMenuCheckboxItem(props: Omit<ComponentProps<typeof Menu.CheckboxItem>, "onChange"> & ItemStyleProps & {
  onCheckedChange?: (checked: boolean) => void
}) {
  return (
    <Menu.CheckboxItem {...omit(props, "class", "inset", "variant", "onCheckedChange", "children")} onChange={props.onCheckedChange} data-slot="dropdown-menu-checkbox-item" class={itemStyle({ inset: props.inset, variant: props.variant, class: cn("pr-8", props.class) })}>
      {props.children}
      <Menu.ItemIndicator class={selectionIndicatorStyle()}><PhCheckIcon /></Menu.ItemIndicator>
    </Menu.CheckboxItem>
  )
}
export function DropdownMenuRadioGroup(props: Omit<ComponentProps<typeof Menu.RadioGroup<string>>, "onChange"> & {
  onValueChange?: (value: string) => void
}) {
  return <Menu.RadioGroup {...omit(props, "onValueChange")} onChange={props.onValueChange} />
}
export function DropdownMenuRadioItem(props: ComponentProps<typeof Menu.RadioItem> & ItemStyleProps) {
  return (
    <Menu.RadioItem {...omit(props, "class", "inset", "variant", "children")} data-slot="dropdown-menu-radio-item" class={itemStyle({ inset: props.inset, variant: props.variant, class: cn("pr-8", props.class) })}>
      {props.children}
      <Menu.ItemIndicator class={selectionIndicatorStyle()}><PhCheckIcon /></Menu.ItemIndicator>
    </Menu.RadioItem>
  )
}
const separatorStyle = tv({ base: "mx-2 my-1 h-px bg-foreground/10" })
export function DropdownMenuSeparator(props: ComponentProps<typeof Menu.Separator>) {
  return <Menu.Separator {...omit(props, "class")} data-slot="dropdown-menu-separator" class={separatorStyle({ class: cn(props.class) })} />
}
