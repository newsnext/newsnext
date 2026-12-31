import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { useBoardRoute, useSwitchBoardLayer } from "@/hooks/use-board-route"
import { daemonDisconnected } from "@/store/daemon-state"
import { useHeaderProgress } from "../use-header-progress"
import { resolveTitleIslandFeature } from "./feature"
import { useNotificationFeature } from "./notification-feature"
import { TitleIslandProgress, TitleIslandProgressGlow } from "./progress"

interface TitleIslandProps {
  additionalFeatures?: readonly TitleIslandFeature[]
  notification: HeaderNotification | null
  onDismissNotification: () => void
}
export function TitleIsland(props: TitleIslandProps) {
  const i18n = useI18n()
  const { board, boardId, layer } = useBoardRoute()
  const progress = useHeaderProgress(() => layer() === "next")
  const themeColor = createMemo(() => board()?.color ?? "red")
  const switchLayer = useSwitchBoardLayer()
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
          if (board()) void switchLayer(boardId(), progress.isNextLayer ? "now" : "next").catch(console.error)
        }}
        outerDecoration={<TitleIslandProgressGlow themeColor={themeColor()} reconnecting={daemonDisconnected()} opacity={progress.opacity} scrollYProgress={progress.scrollYProgress} />}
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
