import type { ComponentProps } from "@solidjs/web"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import * as Menu from "@ui-sdk/solid/menu"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { popupItemIndicatorStyle, popupListStyle, popupListTransition } from "../lib/popup-style"
import { cn } from "../lib/utils"
import { LucideChevronRight, PhCheckIcon } from "./icons"

export { Menu as DropdownMenu, MenuGroup as DropdownMenuGroup, MenuRadioGroup as DropdownMenuRadioGroup, MenuSub as DropdownMenuSub, MenuTrigger as DropdownMenuTrigger } from "@ui-sdk/solid/menu"

type MenuContentProps = Omit<ComponentProps<typeof Menu.MenuContent>, "class"> & { class?: string }
export function DropdownMenuContent(props: MenuContentProps) {
  const scrollRef = useOverlayScrollbars<HTMLDivElement>()
  return <Menu.MenuContent side="bottom" align="start" sideOffset={6} {...omit(props, "class", "ref")} ref={[scrollRef, props.ref]} class={cn(popupListStyle, popupListTransition, "min-w-40 outline-none", props.class)} />
}
const labelStyle = tv({ base: "px-2.5 py-1.5 text-xs text-muted-foreground", variants: { inset: { true: "pl-9.5" } } })
export function DropdownMenuLabel(props: Omit<ComponentProps<typeof Menu.MenuGroupLabel>, "class"> & {
  inset?: boolean
  class?: string
}) {
  return <Menu.MenuGroupLabel {...omit(props, "class", "inset")} class={labelStyle({ inset: props.inset, class: cn(props.class) })} />
}
const itemStyle = tv({ base: "group/dropdown-menu-item relative flex min-h-8 cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-foreground/5 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4", variants: { inset: { true: "pl-9.5" }, variant: { default: "text-foreground [&_svg]:text-muted-foreground data-highlighted:**:text-foreground", destructive: "text-destructive [&_svg]:text-destructive data-highlighted:bg-destructive/10 dark:data-highlighted:bg-destructive/20" } }, defaultVariants: { variant: "default" } })
interface ItemStyleProps {
  class?: string
  inset?: boolean
  variant?: "default" | "destructive"
}
export function DropdownMenuItem(props: Omit<ComponentProps<typeof Menu.MenuItem>, "class"> & ItemStyleProps) {
  return <Menu.MenuItem {...omit(props, "class", "inset", "variant")} class={itemStyle({ inset: props.inset, variant: props.variant, class: cn(props.class) })} />
}
export function DropdownMenuSubTrigger(props: Omit<ComponentProps<typeof Menu.MenuSubTrigger>, "class"> & ItemStyleProps) {
  return (
    <Menu.MenuSubTrigger {...omit(props, "class", "inset", "variant", "children")} class={itemStyle({ inset: props.inset, variant: props.variant, class: cn("data-open:bg-foreground/5", props.class) })}>
      {props.children}
      <LucideChevronRight class="ml-auto size-4" />
    </Menu.MenuSubTrigger>
  )
}
export function DropdownMenuSubContent(props: MenuContentProps) {
  const scrollRef = useOverlayScrollbars<HTMLDivElement>()
  return <Menu.MenuSubContent sideOffset={0} alignOffset={-3} {...omit(props, "class", "ref")} ref={[scrollRef, props.ref]} class={cn(popupListStyle, popupListTransition, "w-auto min-w-36 outline-none", props.class)} />
}
export function DropdownMenuCheckboxItem(props: Omit<ComponentProps<typeof Menu.MenuCheckboxItem>, "class"> & ItemStyleProps) {
  return (
    <Menu.MenuCheckboxItem {...omit(props, "class", "inset", "variant", "children")} class={itemStyle({ inset: props.inset, variant: props.variant, class: cn("pr-8", props.class) })}>
      {props.children}
      <Menu.MenuItemIndicator class={popupItemIndicatorStyle}><PhCheckIcon /></Menu.MenuItemIndicator>
    </Menu.MenuCheckboxItem>
  )
}
export function DropdownMenuRadioItem(props: Omit<ComponentProps<typeof Menu.MenuRadioItem>, "class"> & ItemStyleProps) {
  return (
    <Menu.MenuRadioItem {...omit(props, "class", "inset", "variant", "children")} class={itemStyle({ inset: props.inset, variant: props.variant, class: cn("pr-8", props.class) })}>
      {props.children}
      <Menu.MenuItemIndicator class={popupItemIndicatorStyle}><PhCheckIcon /></Menu.MenuItemIndicator>
    </Menu.MenuRadioItem>
  )
}

export function DropdownMenuSeparator(props: Omit<ComponentProps<typeof Menu.MenuSeparator>, "class"> & { class?: string }) {
  return <Menu.MenuSeparator {...omit(props, "class")} class={cn("mx-2 my-1 h-px bg-foreground/10", props.class)} />
}
