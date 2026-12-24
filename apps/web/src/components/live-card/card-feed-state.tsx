import { Button } from "@newsnext/ui/components/button"
import { useProxiedImage } from "@newsnext/ui/hooks/use-proxied-image"
import { createMemo } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { getCardHeader } from "@/lib/feed/card-presentation"
import { useCardIdentity } from "@/components/card-shell/card-identity"

interface FeedActionStateProps {
  disabled?: boolean
  label: string
  onClick: () => void
  title: string
}
export function FeedActionState(props: FeedActionStateProps) {
  const identity = useCardIdentity()
  const header = createMemo(() => getCardHeader(identity))
  return (
    <div class="flex h-full min-h-56 items-center justify-center px-4 text-center">
      <Button type="button" disabled={props.disabled} variant="secondary" onClick={props.onClick} class="h-10 gap-2 bg-background/50 px-4 font-semibold shadow-sm" aria-label={props.title} title={props.title}>
        <FeedIcon avatarSeed={header().avatarSeed} badge={header().badge} icon={header().icon} appOwnedIcon={header().appOwnedIcon} title={header().name} />
        {props.label}
      </Button>
    </div>
  )
}
export function FeedErrorState(props: {
  onRefresh: () => void
  disabled?: boolean
}) {
  const i18n = useI18n()
  return (<FeedActionState disabled={props.disabled} label={i18n.t("refresh")} onClick={props.onRefresh} title={i18n.t("refreshFeed")} />)
}
export function FeedStatusPattern() {
  const identity = useCardIdentity()
  const image = useProxiedImage(() => identity.icon, { preload: true, get appOwned() {
    return identity.appOwnedIcon
  } })
  return (
    <>
      {!identity.icon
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
