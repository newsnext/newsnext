import type { ComponentProps } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { Avatar as PrimitiveAvatar, AvatarFallback as PrimitiveFallback, AvatarImage as PrimitiveImage } from "@ui-sdk/solid/avatar"
import { createMemo, omit, Show } from "solid-js"

function Avatar(props: Omit<ComponentProps<typeof PrimitiveAvatar>, "class"> & { class?: string } & {
  size?: "default" | "xs" | "sm" | "lg"
}) {
  const rest = omit(props, "class", "size")
  return (<PrimitiveAvatar data-size={props.size ?? "default"} class={cn("group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-5 data-[size=xs]:size-4 dark:after:mix-blend-lighten", props.class)} {...rest} />)
}
function AvatarImage(props: Omit<ComponentProps<typeof PrimitiveImage>, "class"> & { class?: string }) {
  const rest = omit(props, "class", "src", "srcset", "sizes", "crossorigin", "referrerpolicy")
  // Replace the image when request attributes change so an old load cannot reveal it.
  const request = createMemo(() => [props.src, props.srcset, props.sizes, props.crossorigin, props.referrerpolicy] as const)
  return (
    <Show when={request()} keyed>
      {([src, srcset, sizes, crossorigin, referrerpolicy]) => <PrimitiveImage {...rest} crossorigin={crossorigin} referrerpolicy={referrerpolicy} sizes={sizes} srcset={srcset} src={src} class={cn("aspect-square size-full rounded-full object-cover", props.class)} />}
    </Show>
  )
}
function AvatarFallback(props: Omit<ComponentProps<typeof PrimitiveFallback>, "class"> & { class?: string }) {
  const rest = omit(props, "class")
  return (<PrimitiveFallback class={cn("flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs", props.class)} {...rest} />)
}
function AvatarBadge(props: ComponentProps<"span">) {
  const rest = omit(props, "class")
  return (<span data-slot="avatar-badge" class={cn("absolute right-0 bottom-0 z-10 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground bg-blend-color ring-2 ring-background select-none group-data-[size=xs]/avatar:size-2 group-data-[size=xs]/avatar:[&>svg]:hidden group-data-[size=sm]/avatar:size-2 group-data-[size=sm]/avatar:[&>svg]:hidden group-data-[size=default]/avatar:size-4 group-data-[size=default]/avatar:[&>svg]:size-3 group-data-[size=lg]/avatar:size-4 group-data-[size=lg]/avatar:[&>svg]:size-3", props.class)} {...rest} />)
}
function AvatarGroup(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="avatar-group" class={cn("group/avatar-group flex -space-x-2 *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-background", props.class)} {...rest} />)
}
function AvatarGroupCount(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="avatar-group-count" class={cn("relative flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm text-muted-foreground ring-2 ring-background group-has-data-[size=lg]/avatar-group:size-10 group-has-data-[size=sm]/avatar-group:size-5 [&>svg]:size-4 group-has-data-[size=lg]/avatar-group:[&>svg]:size-5 group-has-data-[size=sm]/avatar-group:[&>svg]:size-3", props.class)} {...rest} />)
}
export { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage }
