import type { JSX } from "@solidjs/web"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { CardRefreshProps } from "./card-back-footer"
import type { CardHeaderProps } from "./card-header"
import { CardBackContent, CardShell } from "@newsnext/ui/components/card-shell"
import { PhArrowCircleLeftDuotone } from "@newsnext/ui/components/icons"
import { omit } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { CardBackFooter } from "./card-back-footer"
import { CardHeader, CardHeaderActionButton } from "./card-header"
import { CardBoardSelect } from "./settings/board-select"
import { DeleteCardButton } from "./settings/delete-card-button"

interface CardBackFaceProps extends Omit<CardHeaderProps, "heading" | "actions">, CardRefreshProps {
  definitionId: string
  target?: BoardItemTarget
  onFlip: () => void
  children: JSX.Element
}

export function CardBackFace(props: CardBackFaceProps) {
  const i18n = useI18n()
  const header = omit(props, "active", "children", "definitionId", "onFlip", "refresh", "updatedAt", "refreshError", "target")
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
      <CardBackContent footer={props.target && <CardBackFooter {...props} target={props.target} />}>
        {props.children}
      </CardBackContent>
    </CardShell>
  )
}
