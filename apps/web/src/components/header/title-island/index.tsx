import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { createMemo, createSignal } from "solid-js"
import { currentBoard as storeCurrentBoard } from "@/store/board"
import { useHeaderProgress } from "../use-header-progress"
import { resolveTitleIslandFeature } from "./feature"
import { useNotificationFeature, useThemeFeature, useTrashFeature } from "./features"
import { TitleIslandProgress, TitleIslandProgressGlow } from "./progress"

export interface TitleIslandProps {
  additionalFeatures?: readonly TitleIslandFeature[]
  notification: HeaderNotification | null
  onDismissNotification: () => void
  width?: number
}
export function TitleIsland(props: TitleIslandProps) {
  const surfaceRef = { current: null as HTMLDivElement | null }
  const progress = useHeaderProgress()
  const themeColor = createMemo(() => storeCurrentBoard()?.color ?? "red")
  const themeFeature = useThemeFeature()
  const notificationFeature = useNotificationFeature(() => props.notification, props.onDismissNotification)
  const trashFeature = useTrashFeature(surfaceRef)
  const activeFeature = createMemo(() => resolveTitleIslandFeature([
    themeFeature.feature,
    notificationFeature(),
    trashFeature(),
    ...props.additionalFeatures ?? [],
  ]))
  const [panelFeature] = createSignal<TitleIslandFeature | null>(previous => activeFeature() ?? previous ?? null)
  return (
    <>
      <div class="h-11 shrink-0" style={{ width: `${props.width ?? 150}px` }} />

      <DynamicIsland
        top={26}
        expanded={activeFeature() !== null}
        blockOutsideInteraction={activeFeature()?.blockOutsideInteraction ?? false}
        wrapperClassName="absolute inset-x-0"
        surfaceRef={(node) => {
          surfaceRef.current = node
        }}
        class={activeFeature()?.surfaceClassName}
        smallClassName="flex items-center gap-2 px-4"
        smallHeight={40}
        smallWidth={props.width ?? 150}
        largeWidth={activeFeature()?.width ?? (props.width ?? 150)}
        largeHeight={activeFeature()?.height ?? 40}
        onChange={(isSmall) => {
          if (isSmall) {
            activeFeature()?.onDismiss?.()
          } else {
            themeFeature.open()
          }
        }}
        outerDecoration={isSmall => isSmall
          ? (<TitleIslandProgressGlow opacity={progress.opacity} scrollYProgress={progress.scrollYProgress} />)
          : null}
      >
        {isSmall => isSmall
          ? <TitleIslandProgress {...progress} themeColor={themeColor()} />
          : panelFeature()?.content}
      </DynamicIsland>
    </>
  )
}
