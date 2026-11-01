import type { ComponentProps } from "@solidjs/web"
import * as AvatarPrimitive from "@newsnext/primitives/image"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const avatarStyle = tv({
  base: "group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-5 data-[size=xs]:size-4 dark:after:mix-blend-lighten",
})
const avatarImageStyle = tv({
  base: "aspect-square size-full rounded-full object-cover",
})
const avatarFallbackStyle = tv({
  base: "flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs",
})
const avatarBadgeStyle = tv({
  base: "absolute right-0 bottom-0 z-10 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground bg-blend-color ring-2 ring-background select-none group-data-[size=xs]/avatar:size-2 group-data-[size=xs]/avatar:[&>svg]:hidden group-data-[size=sm]/avatar:size-2 group-data-[size=sm]/avatar:[&>svg]:hidden group-data-[size=default]/avatar:size-4 group-data-[size=default]/avatar:[&>svg]:size-3 group-data-[size=lg]/avatar:size-4 group-data-[size=lg]/avatar:[&>svg]:size-3",
})
const avatarGroupStyle = tv({
  base: "group/avatar-group flex -space-x-2 *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-background",
})
const avatarGroupCountStyle = tv({
  base: "relative flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm text-muted-foreground ring-2 ring-background group-has-data-[size=lg]/avatar-group:size-10 group-has-data-[size=sm]/avatar-group:size-5 [&>svg]:size-4 group-has-data-[size=lg]/avatar-group:[&>svg]:size-5 group-has-data-[size=sm]/avatar-group:[&>svg]:size-3",
})
function Avatar(props: ComponentProps<typeof AvatarPrimitive.Root> & {
  size?: "default" | "xs" | "sm" | "lg"
}) {
  const rest = omit(props, "class", "size")
  return (<AvatarPrimitive.Root data-slot="avatar" data-size={props.size ?? "default"} class={avatarStyle({ class: cn(props.class) })} {...rest} />)
}
function AvatarImage(props: ComponentProps<typeof AvatarPrimitive.Img>) {
  const rest = omit(props, "class")
  return (<AvatarPrimitive.Img data-slot="avatar-image" class={avatarImageStyle({ class: cn(props.class) })} {...rest} />)
}
function AvatarFallback(props: ComponentProps<typeof AvatarPrimitive.Fallback>) {
  const rest = omit(props, "class")
  return (<AvatarPrimitive.Fallback data-slot="avatar-fallback" class={avatarFallbackStyle({ class: cn(props.class) })} {...rest} />)
}
function AvatarBadge(props: ComponentProps<"span">) {
  const rest = omit(props, "class")
  return (<span data-slot="avatar-badge" class={avatarBadgeStyle({ class: cn(props.class) })} {...rest} />)
}
function AvatarGroup(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="avatar-group" class={avatarGroupStyle({ class: cn(props.class) })} {...rest} />)
}
function AvatarGroupCount(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="avatar-group-count" class={avatarGroupCountStyle({ class: cn(props.class) })} {...rest} />)
}
export { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage }
