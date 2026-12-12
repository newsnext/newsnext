import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { useNavigate } from "@tanstack/solid-router"
import { createMemo, createSignal } from "solid-js"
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
  width?: number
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
  const [retainedFeature] = createSignal<TitleIslandFeature | null>(previous => activeFeature() ?? previous ?? null)
  return (
    <>
      <div class="h-11 shrink-0" style={{ width: `${props.width ?? 150}px` }} />

      <DynamicIsland
        top={26}
        expanded={activeFeature() !== null}
        blockOutsideInteraction={activeFeature()?.blockOutsideInteraction ?? false}
        wrapperClassName="absolute inset-x-0"
        smallClassName="flex items-center gap-2 px-4"
        smallHeight={40}
        smallWidth={props.width ?? 150}
        largeWidth={activeFeature()?.width ?? (props.width ?? 150)}
        largeHeight={activeFeature()?.height ?? 40}
        onChange={(isSmall) => {
          if (isSmall) {
            activeFeature()?.onDismiss?.()
          } else {
            const board = storeCurrentBoard()
            if (board) {
              void navigate({
                to: "/board/$boardId",
                params: { boardId: board.id },
                search: { layer: progress.isNextLayer ? "now" : "next" },
                replace: true,
              }).catch(console.error)
            }
          }
        }}
        outerDecoration={isSmall => isSmall && !daemonDisconnected()
          ? (<TitleIslandProgressGlow opacity={progress.opacity} scrollYProgress={progress.scrollYProgress} />)
          : null}
      >
        {isSmall => isSmall
          ? (daemonDisconnected()
              ? (
                  <div role="status" class="flex w-full items-center justify-center gap-2 text-xs text-muted-foreground">
                    <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span class="truncate">{i18n.t("backendReconnecting")}</span>
                  </div>
                )
              : <TitleIslandProgress {...progress} themeColor={themeColor()} />)
          : retainedFeature()?.content}
      </DynamicIsland>
    </>
  )
}
