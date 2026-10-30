import type { ReactNode } from "react"
import { Button } from "@newsnext/ui/components/button"
import { useProxiedImage } from "@newsnext/ui/hooks/use-proxied-image"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/card-presentation"
import { PhInfo } from "../icons/ph"
import { useLiveCardIdentity } from "./live-card-identity-context"

interface FeedActionStateProps {
  disabled?: boolean
  label: string
  onClick: () => void
  title: string
}

function FeedActionState({
  disabled,
  label,
  onClick,
  title,
}: FeedActionStateProps) {
  const identity = useLiveCardIdentity()
  const { header } = createCardPresentation({ card: identity })
  return (
    <div className="flex h-full min-h-56 items-center justify-center px-4 text-center">
      <Button
        type="button"
        disabled={disabled}
        variant="outline"
        tone="theme"
        onClick={onClick}
        className="h-10 gap-2 bg-background/50 px-4 font-semibold shadow-sm backdrop-blur"
        aria-label={title}
        title={title}
      >
        <FeedIcon badge={header.badge} icon={header.icon} title={header.name} />
        {label}
      </Button>
    </div>
  )
}

export function FeedLoginState({
  sourceTitle,
  loginUrl,
}: {
  sourceTitle: string
  loginUrl: string
}) {
  const { t } = useI18n()
  return (
    <FeedActionState
      label={t("logIn")}
      onClick={() => window.open(loginUrl, "_blank")}
      title={t("logInTo", { source: sourceTitle })}
    />
  )
}

export function FeedErrorState({
  onRefresh,
  disabled,
}: {
  onRefresh: () => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  return (
    <FeedActionState
      disabled={disabled}
      label={t("refresh")}
      onClick={onRefresh}
      title={t("refreshFeed")}
    />
  )
}

export function FeedStatusPattern({
  icon,
}: {
  icon?: string
}) {
  const image = useProxiedImage(icon, { preload: true })
  if (!icon) {
    return null
  }

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute -inset-8 rotate-[-8deg] opacity-[0.015] saturate-75 mix-blend-multiply dark:mix-blend-screen"
      style={{
        backgroundImage: image.loaded ? `url(${JSON.stringify(image.src)})` : undefined,
        backgroundRepeat: "repeat",
        backgroundSize: "48px 48px",
      }}
    />
  )
}

export function FeedStatusMessage({
  message,
  action,
}: {
  message: ReactNode
  action?: ReactNode
}) {
  return (
    <div role="alert" className="relative z-10 max-h-40 shrink-0 overflow-y-auto border-t border-foreground/10 bg-background/45 px-3 py-2 backdrop-blur-sm">
      <div className="flex items-start justify-center gap-1 text-pretty text-xs leading-5 text-muted-foreground">
        <PhInfo className="mt-1 size-[1em] shrink-0" />
        <div className="min-w-0 flex-1 wrap-anywhere">{message}</div>
      </div>
      {action && <div className="mt-2 flex justify-end">{action}</div>}
    </div>
  )
}
