import type { Color } from "@newsnext/shared/types"
import type { JSX } from "@solidjs/web"
import { Avatar, AvatarBadge, AvatarFallback } from "@newsnext/ui/components/avatar"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal } from "solid-js"
import { CardAvatar } from "@/components/card-shell/card-avatar"
import { useI18n } from "@/hooks/use-i18n"

interface FeedIconProps {
  avatarSeed?: string
  badge?: string
  class?: string
  color?: Color
  icon?: string
  size?: "default" | "xs" | "sm"
  title: string
  onImageStatusChange?: (source: string, loaded: boolean) => void
}
function FeedIconImage(props: {
  icon: string
  alt: string
  fallback: JSX.Element
  onImageStatusChange?: FeedIconProps["onImageStatusChange"]
}): JSX.Element {
  const source = createMemo(() => props.icon)
  const [failed, setFailed] = createSignal(() => {
    source()
    return false
  })
  return (
    <>
      {failed()
        ? props.fallback
        : (
            <ProxiedImage
              class="aspect-square size-full rounded-[inherit] object-cover"
              src={props.icon}
              alt={props.alt}
              onLoad={() => props.onImageStatusChange?.(props.icon, true)}
              onError={() => {
                props.onImageStatusChange?.(props.icon, false)
                setFailed(true)
              }}
            />
          )}
    </>
  )
}
export function FeedIcon(props: FeedIconProps): JSX.Element {
  const i18n = useI18n()
  const alt = createMemo(() => i18n.t("feedIconAlt", { title: props.title }))
  const fallback = () => (
    <AvatarFallback class="rounded-[inherit] bg-theme-400">
      <CardAvatar seed={props.avatarSeed ?? props.title} title={alt()} />
    </AvatarFallback>
  )
  return (
    <Avatar class={cn("rounded-full after:rounded-full after:border-0", props.color, props.class)} size={props.size ?? "xs"}>
      {props.icon
        ? <FeedIconImage icon={props.icon} alt={alt()} fallback={fallback()} onImageStatusChange={props.onImageStatusChange} />
        : fallback()}
      {props.badge && (
        <AvatarBadge class="-right-0.5 -bottom-0.5 overflow-hidden bg-transparent drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)] ring-0">
          <FeedIconImage icon={props.badge} alt={i18n.t("feedBadgeAlt", { title: props.title })} fallback={null} onImageStatusChange={props.onImageStatusChange} />
        </AvatarBadge>
      )}
    </Avatar>
  )
}
