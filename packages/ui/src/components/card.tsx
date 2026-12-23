import type { ComponentProps, JSX } from "@solidjs/web"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const cardStyle = tv({
  base: "group/card flex flex-col text-sm text-foreground",
  variants: {
    variant: { default: "[--card-inset:var(--inset-page)] gap-(--card-inset) bg-background py-(--card-inset) has-[>img:first-child]:pt-0 data-[size=sm]:[--card-inset:var(--inset-reading)]", subtle: "[--card-inset:var(--inset-panel)] relative isolate gap-0 bg-foreground/5 dark:bg-foreground/3" },
  },
})

function Card(props: Omit<ComponentProps<"div">, "style"> & {
  style?: JSX.CSSProperties
  size?: "default" | "sm"
  variant?: "default" | "subtle"
}): JSX.Element {
  const rest = omit(props, "class", "size", "variant", "children")
  return (
    <SquircleBox radius="panel" data-slot="card" data-size={props.size ?? "default"} data-variant={props.variant ?? "default"} class={cardStyle({ variant: props.variant ?? "default", class: cn(props.class) })} {...rest}>
      {props.children}
    </SquircleBox>
  )
}
function CardHeader(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-header" class={cn("group/card-header @container/card-header grid auto-rows-min items-start gap-2 px-(--card-inset) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-inset)", props.class)} {...rest} />)
}
function CardTitle(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-title" class={cn("text-base font-medium", props.class)} {...rest} />)
}
function CardDescription(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-description" class={cn("text-sm text-muted-foreground", props.class)} {...rest} />)
}
function CardAction(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-action" class={cn("col-start-2 row-span-2 row-start-1 self-start justify-self-end", props.class)} {...rest} />)
}
function CardContent(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-content" class={cn("px-(--card-inset) group-data-[variant=subtle]/card:relative group-data-[variant=subtle]/card:py-(--card-inset)", props.class)} {...rest} />)
}
function CardFooter(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-footer" class={cn("flex items-center px-(--card-inset) [.border-t]:pt-(--card-inset)", props.class)} {...rest} />)
}
export { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle }
