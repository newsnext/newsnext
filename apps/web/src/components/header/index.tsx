import type { HeaderNotification } from "./notification"
import { createSignal } from "solid-js"
import { useDesktopNavigation } from "@/hooks/use-desktop-navigation"
import { isDesktop } from "@/lib/desktop"
import { SearchDialog } from "../search"
import { BoardNav } from "./board-nav"
import { DateTime } from "./date-time"
import { SettingsMenu } from "./settings-menu"
import { TitleIsland } from "./title-island"
import { useCardDragFeature } from "./title-island/card-drag"

export function Header() {
  const [notification, setNotification] = createSignal<HeaderNotification | null>(null)
  const cardDragFeature = useCardDragFeature(setNotification)
  useDesktopNavigation(setNotification)
  const dismissNotification = () => setNotification(null)
  return (
    // Only interactive islands and the desktop drag region receive pointer events.
    <header class="sticky top-0 inset-x-0 z-50 shrink-0 px-4 py-6 pointer-events-none sm:px-8">
      {isDesktop() && (<div aria-hidden="true" class="[--app-region:drag] absolute inset-x-0 top-0 h-6 cursor-default pointer-events-auto select-none" />)}
      <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[2.75rem_auto] items-center gap-2 md:h-11 md:grid-rows-1">
        {/* Left Section */}
        <div class="col-span-3 row-start-2 flex min-w-0 items-center justify-center md:col-span-1 md:col-start-1 md:row-start-1 md:justify-end md:pr-12">
          <BoardNav onNotify={setNotification} />
        </div>

        <div class="col-start-1 row-start-1 justify-self-end">
          <SearchDialog />
        </div>

        {/* Center Section - Title Island */}
        <div class="col-start-2 row-start-1">
          <TitleIsland width={150} notification={notification()} onDismissNotification={dismissNotification} additionalFeatures={cardDragFeature() ? [cardDragFeature()!] : []} />
        </div>

        {/* Right Section - DateTime, Settings */}
        <div class="col-start-3 row-start-1 flex min-w-0 items-center justify-start gap-2">
          <DateTime class="max-md:hidden" />
          <SettingsMenu />
        </div>
      </div>
    </header>
  )
}
