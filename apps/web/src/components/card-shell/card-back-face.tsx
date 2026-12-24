import type { JSX } from "@solidjs/web"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { CardHeaderProps } from "./card-header"
import { CardBackContent, CardShell } from "@newsnext/ui/components/card-shell"
import { omit } from "solid-js"
import { PhArrowCircleLeftDuotone, PhArrowCounterClockwiseDuotone } from "@/components/icons/ph"
import { useI18n } from "@/hooks/use-i18n"
import { CardHeader, CardHeaderActionButton } from "./card-header"
import { CardId } from "./card-id"
import { CardBoardSelect } from "./settings/board-select"
import { DeleteCardButton } from "./settings/delete-card-button"

export interface CardRefresh {
  isFetching: boolean
  refetch: () => void
}

interface CardBackFaceProps extends Omit<CardHeaderProps, "heading" | "actions"> {
  active: boolean
  definitionId: string
  refresh?: CardRefresh
  target?: BoardItemTarget
  onFlip: () => void
  children: JSX.Element
}

export function CardBackFace(props: CardBackFaceProps) {
  const i18n = useI18n()
  const header = omit(props, "active", "children", "definitionId", "onFlip", "refresh", "target")
  return (
    <CardShell
      header={(
        <CardHeader
          {...header}
          heading={props.target
            ? <CardBoardSelect target={props.target} />
            : <span class="text-base font-bold">{i18n.t("cardDisplay")}</span>}
          actions={(
            <>
              {props.target && <DeleteCardButton target={props.target} />}
              {props.refresh && (
                <CardHeaderActionButton
                  type="button"
                  aria-label={i18n.t("refresh")}
                  title={i18n.t("refresh")}
                  aria-busy={props.refresh.isFetching ? "true" : "false"}
                  disabled={!props.active || props.refresh.isFetching}
                  onClick={() => void props.refresh?.refetch()}
                >
                  <PhArrowCounterClockwiseDuotone class={props.active && props.refresh.isFetching ? "motion-safe:animate-spin [animation-direction:reverse]" : undefined} />
                </CardHeaderActionButton>
              )}
              <CardHeaderActionButton
                type="button"
                aria-label={i18n.t(props.target?.kind === "widget" ? "widgetFront" : "showLiveCardFront")}
                onClick={(event) => {
                  event.stopPropagation()
                  props.onFlip()
                }}
              >
                <PhArrowCircleLeftDuotone />
              </CardHeaderActionButton>
            </>
          )}
        />
      )}
    >
      <CardBackContent footer={props.target && <CardId target={props.target} definitionId={props.definitionId} />}>
        {props.children}
      </CardBackContent>
    </CardShell>
  )
}
