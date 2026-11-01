import type { ComponentProps } from "@solidjs/web"
import type { VariantProps } from "tailwind-variants"
import * as TabsPrimitive from "@newsnext/primitives/tabs"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const tabsStyle = tv({
  base: "group/tabs flex gap-2 data-[orientation=horizontal]:flex-col",
})
const tabsTriggerStyle = tv({
  base: "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-xl border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start group-data-[orientation=vertical]/tabs:px-2.5 group-data-[orientation=vertical]/tabs:py-1.5 hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-selected:bg-transparent dark:group-data-[variant=line]/tabs-list:data-selected:border-transparent dark:group-data-[variant=line]/tabs-list:data-selected:bg-transparent data-selected:bg-background data-selected:text-foreground dark:data-selected:border-input dark:data-selected:bg-input/30 dark:data-selected:text-foreground after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:bottom-[-5px] group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=vertical]/tabs:after:inset-y-0 group-data-[orientation=vertical]/tabs:after:-right-1 group-data-[orientation=vertical]/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-selected:after:opacity-100",
})
const tabsContentStyle = tv({
  base: "flex-1 text-sm outline-none",
})
function Tabs<Value extends string = string>(props: Omit<ComponentProps<typeof TabsPrimitive.Root>, "onChange"> & {
  value?: Value
  onValueChange?: (value: Value) => void
}) {
  const rest = omit(props, "class", "onValueChange")
  return (<TabsPrimitive.Root onChange={value => props.onValueChange?.(value as Value)} data-slot="tabs" class={tabsStyle({ class: cn(props.class) })} {...rest} />)
}
const tabsListVariants = tv({
  base: "group/tabs-list inline-flex w-fit items-center justify-center rounded-3xl p-[3px] text-muted-foreground group-data-[orientation=horizontal]/tabs:h-9 group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col group-data-[orientation=vertical]/tabs:rounded-2xl data-[variant=line]:rounded-none",
  variants: {
    variant: {
      default: "bg-muted",
      line: "gap-1 bg-transparent",
    },
  },
  defaultVariants: {
    variant: "default",
  },
})
function TabsList(props: ComponentProps<typeof TabsPrimitive.List> & VariantProps<typeof tabsListVariants>) {
  const rest = omit(props, "class", "variant")
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={props.variant ?? "default"}
      class={tabsListVariants({
        variant: props.variant ?? "default",
        class: cn(props.class),
      })}
      {...rest}
    />
  )
}
function TabsTrigger(props: ComponentProps<typeof TabsPrimitive.Trigger>) {
  const rest = omit(props, "class")
  return (<TabsPrimitive.Trigger data-slot="tabs-trigger" class={tabsTriggerStyle({ class: cn(props.class) })} {...rest} />)
}
function TabsContent(props: ComponentProps<typeof TabsPrimitive.Content>) {
  const rest = omit(props, "class")
  return (<TabsPrimitive.Content data-slot="tabs-content" class={tabsContentStyle({ class: cn(props.class) })} {...rest} />)
}
export { Tabs, TabsContent, TabsList, tabsListVariants, TabsTrigger }
