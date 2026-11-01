import type { ComponentProps, JSX } from "@solidjs/web"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const cardStyle = tv({
  base: "group/card flex flex-col text-sm text-foreground",
  variants: {
    variant: { default: "gap-6 bg-background py-6 has-[>img:first-child]:pt-0 data-[size=sm]:gap-4 data-[size=sm]:py-4", subtle: "relative isolate gap-0 bg-foreground/5 dark:bg-foreground/3" },
  },
})
const cardHeaderStyle = tv({
  base: "group/card-header @container/card-header grid auto-rows-min items-start gap-2 rounded-t-xl px-6 group-data-[size=sm]/card:px-4 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-6 group-data-[size=sm]/card:[.border-b]:pb-4",
})
const cardTitleStyle = tv({
  base: "text-base font-medium",
})
const cardDescriptionStyle = tv({
  base: "text-sm text-muted-foreground",
})
const cardActionStyle = tv({
  base: "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
})
const cardContentStyle = tv({
  base: "px-6 group-data-[size=sm]/card:px-4 group-data-[variant=subtle]/card:relative group-data-[variant=subtle]/card:p-4",
})
const cardFooterStyle = tv({
  base: "flex items-center rounded-b-xl px-6 group-data-[size=sm]/card:px-4 [.border-t]:pt-6 group-data-[size=sm]/card:[.border-t]:pt-4",
})
function Card(props: Omit<ComponentProps<"div">, "style"> & {
  style?: import("@solidjs/web").JSX.CSSProperties
} & {
  size?: "default" | "sm"
  variant?: "default" | "subtle"
}): JSX.Element {
  const rest = omit(props, "class", "size", "variant", "children")
  return (
    <SquircleBox radius="2xl" data-slot="card" data-size={props.size ?? "default"} data-variant={props.variant ?? "default"} class={cardStyle({ variant: props.variant ?? "default", class: cn(props.class) })} {...rest}>
      {props.children}
    </SquircleBox>
  )
}
function CardHeader(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-header" class={cardHeaderStyle({ class: cn(props.class) })} {...rest} />)
}
function CardTitle(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-title" class={cardTitleStyle({ class: cn(props.class) })} {...rest} />)
}
function CardDescription(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-description" class={cardDescriptionStyle({ class: cn(props.class) })} {...rest} />)
}
function CardAction(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-action" class={cardActionStyle({ class: cn(props.class) })} {...rest} />)
}
function CardContent(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-content" class={cardContentStyle({ class: cn(props.class) })} {...rest} />)
}
function CardFooter(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="card-footer" class={cardFooterStyle({ class: cn(props.class) })} {...rest} />)
}
export { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle }
