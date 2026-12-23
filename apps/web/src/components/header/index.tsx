import type { HeaderNotification } from "./notification"
import { createSignal } from "solid-js"
import { selectDaemonBackend } from "@/lib/backend"
import { isDesktopWindow, isHosted, pwaEnabled } from "@/lib/runtime"
import { SearchDialog } from "../search"
import { BoardNav } from "./board-nav"
import { DateTime } from "./date-time"
import { SettingsMenu } from "./settings-menu"
import { TitleIsland } from "./title-island"
import { useCardDragFeature } from "./title-island/card-drag"
import { useUpdateNotification } from "./use-update-notification"

export function Header() {
  const [notification, setNotification] = createSignal<HeaderNotification | null>(null)
  const cardDragFeature = useCardDragFeature(setNotification)
  const update = pwaEnabled ? useUpdateNotification() : null
  const dismissNotification = () => notification() ? setNotification(null) : update?.dismiss()
  return (
    <header class="sticky top-0 inset-x-0 z-50 shrink-0 px-(--inset-reading) py-(--inset-page) pointer-events-none sm:px-(--inset-page)">
      {isDesktopWindow && <div aria-hidden="true" class="[--app-region:drag] absolute inset-x-0 top-0 h-6 cursor-default pointer-events-auto select-none" />}
      <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[2.75rem_auto] items-center gap-2 md:h-11 md:grid-rows-1">
        <div class="col-span-3 row-start-2 flex min-w-0 items-center justify-center md:col-span-1 md:col-start-1 md:row-start-1 md:justify-end md:pr-12">
          <BoardNav onNotify={setNotification} />
        </div>

        <div class="col-start-1 row-start-1 justify-self-end">
          <SearchDialog />
        </div>

        <div class="col-start-2 row-start-1">
          <TitleIsland notification={notification() ?? (cardDragFeature() ? null : update?.notification() ?? null)} onDismissNotification={dismissNotification} additionalFeatures={cardDragFeature() ? [cardDragFeature()!] : []} />
        </div>

        <div class="col-start-3 row-start-1 flex min-w-0 items-center justify-start gap-2">
          <SettingsMenu onSwitch={isHosted ? selectDaemonBackend : undefined} onRefresh={update?.deferred()} />
          <DateTime class="max-md:hidden" />
        </div>
      </div>
    </header>
  )
}
