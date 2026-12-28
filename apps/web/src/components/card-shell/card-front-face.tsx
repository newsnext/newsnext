import type { FeedTitle } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { BoardItemKind } from "@/lib/board/board-item"
import type { CardHeaderProps } from "./card-header"
import type { CardDisplayIdentity } from "./card-identity"
import { CardPanel, CardShell } from "@newsnext/ui/components/card-shell"
import { PhInfo, PhInfoDuotone } from "@newsnext/ui/components/icons"
import { useI18n } from "@/hooks/use-i18n"
import { CardHeader, CardHeaderActionButton } from "./card-header"
import { CardIdentityContext } from "./card-identity"

interface CardFrontFaceProps extends Omit<CardHeaderProps, "heading" | "actions" | "title">, Pick<CardDisplayIdentity, "color" | "collection"> {
  title?: FeedTitle
  kind: BoardItemKind
  onFlip?: () => void
  actions?: JSX.Element
  fetching?: boolean
  status?: string
  statusAction?: JSX.Element
  clipOnChild?: boolean
  children: JSX.Element
}

export function CardFrontFace(props: CardFrontFaceProps) {
  const i18n = useI18n()
  const identity: CardDisplayIdentity = {
    get title() {
      return props.title?.length ? props.title : [props.sourceTitle]
    },
    get color() {
      return props.color
    },
    get collection() {
      return props.collection
    },
    get avatarSeed() {
      return props.avatarSeed ?? props.sourceTitle
    },
    get icon() {
      return props.icon
    },
    get appOwnedIcon() {
      return props.appOwnedIcon
    },
    get badge() {
      return props.badge
    },
  }
  return (
    <CardShell
      header={(
        <CardHeader
          {...identity}
          sourceTitle={props.sourceTitle}
          desc={props.desc}
          home={props.home}
          dragHandleRef={props.dragHandleRef}
          actions={(
            <>
              {props.actions}
              {props.onFlip && (
                <CardHeaderActionButton type="button" onClick={props.onFlip} aria-label={i18n.t(props.kind === "widget" ? "widgetDetails" : "showLiveCardDetails")}>
                  <PhInfoDuotone />
                </CardHeaderActionButton>
              )}
            </>
          )}
        />
      )}
    >
      <CardPanel isFetching={props.fetching} clipOnChild={props.clipOnChild && !props.status}>
        <CardIdentityContext value={identity}>{props.children}</CardIdentityContext>
        {props.status && <CardStatusMessage message={props.status} action={props.statusAction} />}
      </CardPanel>
    </CardShell>
  )
}

function CardStatusMessage(props: {
  message: JSX.Element
  action?: JSX.Element
}) {
  return (
    <div role="alert" class="relative z-10 max-h-40 shrink-0 overflow-y-auto border-t border-foreground/10 bg-background/45 p-(--inset-panel)">
      <div class="flex items-start justify-center gap-1 text-pretty text-xs leading-5 text-muted-foreground">
        <PhInfo class="mt-1 size-[1em] shrink-0" />
        <div class="min-w-0 flex-1 wrap-anywhere">{props.message}</div>
      </div>
      {props.action && <div class="mt-2 flex justify-end">{props.action}</div>}
    </div>
  )
}
