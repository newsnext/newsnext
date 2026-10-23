import type { Color } from "@newsnext/shared/types"
import type { ReactNode } from "react"
import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
} from "@newsnext/ui/components/avatar"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { useState } from "react"
import { CardAvatar } from "@/components/card-shell/card-avatar"
import { useI18n } from "@/hooks/use-i18n"

interface FeedIconProps {
  avatarSeed?: string
  badge?: string
  className?: string
  color?: Color
  icon?: string
  size?: "default" | "xs" | "sm"
  title: string
  onImageStatusChange?: (source: string, loaded: boolean) => void
}

function FeedIconImage({ icon, alt, fallback, onImageStatusChange }: {
  icon: string
  alt: string
  fallback: ReactNode
  onImageStatusChange?: FeedIconProps["onImageStatusChange"]
}): ReactNode {
  const [failed, setFailed] = useState(false)

  if (failed) return fallback

  return (
    <ProxiedImage
      className="aspect-square size-full rounded-[inherit] object-cover"
      src={icon}
      alt={alt}
      onLoad={() => onImageStatusChange?.(icon, true)}
      onError={() => {
        onImageStatusChange?.(icon, false)
        setFailed(true)
      }}
    />
  )
}

export function FeedIcon({
  avatarSeed,
  badge,
  className,
  color,
  icon,
  size = "xs",
  title,
  onImageStatusChange,
}: FeedIconProps): ReactNode {
  const { t } = useI18n()
  const alt = t("feedIconAlt", { title })
  const fallback = (
    <AvatarFallback className="rounded-[inherit] bg-theme-400">
      <CardAvatar seed={avatarSeed ?? title} title={alt} />
    </AvatarFallback>
  )
  return (
    <Avatar
      className={cn("rounded-full after:rounded-full after:border-0", color, className)}
      size={size}
    >
      {icon
        ? <FeedIconImage key={icon} icon={icon} alt={alt} fallback={fallback} onImageStatusChange={onImageStatusChange} />
        : fallback}
      {badge && (
        <AvatarBadge className="-right-0.5 -bottom-0.5 overflow-hidden bg-transparent drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)] ring-0">
          <FeedIconImage
            key={badge}
            icon={badge}
            alt={t("feedBadgeAlt", { title })}
            fallback={null}
            onImageStatusChange={onImageStatusChange}
          />
        </AvatarBadge>
      )}
    </Avatar>
  )
}
