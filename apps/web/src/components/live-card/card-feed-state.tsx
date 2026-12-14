import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { useProxiedImage } from "@newsnext/ui/hooks/use-proxied-image"
import { createMemo } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { openLoginUrl } from "@/lib/browser"
import { createCardPresentation } from "@/lib/feed/card-presentation"
import { PhInfo } from "../icons/ph"
import { useLiveCardIdentity } from "./live-card-identity-context"

interface FeedActionStateProps {
  disabled?: boolean
  label: string
  onClick: () => void
  title: string
}
function FeedActionState(props: FeedActionStateProps) {
  const identity = useLiveCardIdentity()
  const presentation = createMemo(() => createCardPresentation({ card: identity }))
  return (
    <div class="flex h-full min-h-56 items-center justify-center px-4 text-center">
      <Button type="button" disabled={props.disabled} variant="secondary" onClick={props.onClick} class="h-10 gap-2 bg-background/50 px-4 font-semibold shadow-sm backdrop-blur" aria-label={props.title} title={props.title}>
        <FeedIcon badge={presentation().header.badge} icon={presentation().header.icon} appOwnedIcon={identity.appOwnedIcon} title={presentation().header.name} />
        {props.label}
      </Button>
    </div>
  )
}
export function FeedLoginState(props: {
  sourceTitle: string
  loginUrl: string
}) {
  const i18n = useI18n()
  return (<FeedActionState label={i18n.t("logIn")} onClick={() => openLoginUrl(props.loginUrl)} title={i18n.t("logInTo", { source: props.sourceTitle })} />)
}
export function FeedErrorState(props: {
  onRefresh: () => void
  disabled?: boolean
}) {
  const i18n = useI18n()
  return (<FeedActionState disabled={props.disabled} label={i18n.t("refresh")} onClick={props.onRefresh} title={i18n.t("refreshFeed")} />)
}
export function FeedStatusPattern(props: {
  icon?: string
  appOwned?: boolean
}) {
  const image = useProxiedImage(() => props.icon, { preload: true, get appOwned() {
    return props.appOwned
  } })
  return (
    <>
      {!props.icon
        ? null
        : (
            <div
              aria-hidden="true"
              class="pointer-events-none absolute -inset-8 rotate-[-8deg] opacity-[0.015] saturate-75 mix-blend-multiply dark:mix-blend-screen"
              style={{
                "background-image": image.loaded ? `url(${JSON.stringify(image.src)})` : undefined,
                "background-repeat": "repeat",
                "background-size": "48px 48px",
              }}
            />
          )}
    </>
  )
}
export function FeedStatusMessage(props: {
  message: JSX.Element
  action?: JSX.Element
}) {
  return (
    <div role="alert" class="relative z-10 max-h-40 shrink-0 overflow-y-auto border-t border-foreground/10 bg-background/45 p-2 backdrop-blur-sm">
      <div class="flex items-start justify-center gap-1 text-pretty text-xs leading-5 text-muted-foreground">
        <PhInfo class="mt-1 size-[1em] shrink-0" />
        <div class="min-w-0 flex-1 wrap-anywhere">{props.message}</div>
      </div>
      {props.action && <div class="mt-2 flex justify-end">{props.action}</div>}
    </div>
  )
}
