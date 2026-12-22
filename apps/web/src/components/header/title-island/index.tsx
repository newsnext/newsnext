import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { useNavigate } from "@tanstack/solid-router"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { currentBoard as storeCurrentBoard } from "@/store/board"
import { daemonDisconnected } from "@/store/daemon-state"
import { useHeaderProgress } from "../use-header-progress"
import { resolveTitleIslandFeature } from "./feature"
import { useNotificationFeature } from "./notification-feature"
import { TitleIslandProgress, TitleIslandProgressGlow } from "./progress"

export interface TitleIslandProps {
  additionalFeatures?: readonly TitleIslandFeature[]
  notification: HeaderNotification | null
  onDismissNotification: () => void
}
export function TitleIsland(props: TitleIslandProps) {
  const i18n = useI18n()
  const progress = useHeaderProgress()
  const themeColor = createMemo(() => storeCurrentBoard()?.color ?? "red")
  const navigate = useNavigate()
  const notificationFeature = useNotificationFeature(() => props.notification, props.onDismissNotification)
  const activeFeature = createMemo(() => resolveTitleIslandFeature([
    notificationFeature(),
    ...props.additionalFeatures ?? [],
  ]))
  return (
    <div class="h-11 w-[150px] shrink-0">
      <DynamicIsland
        top={26}
        expanded={activeFeature()}
        onActivate={() => {
          const board = storeCurrentBoard()
          if (board) {
            void navigate({
              to: "/board/$boardId",
              params: { boardId: board.id },
              search: { layer: progress.isNextLayer ? "now" : "next" },
              replace: true,
            }).catch(console.error)
          }
        }}
        outerDecoration={<TitleIslandProgressGlow reconnecting={daemonDisconnected()} opacity={progress.opacity} scrollYProgress={progress.scrollYProgress} />}
      >
        <TitleIslandProgress
          {...progress}
          themeColor={themeColor()}
          reconnecting={daemonDisconnected()}
          reconnectingLabel={i18n.t("backendReconnecting")}
        />
      </DynamicIsland>
    </div>
  )
}
