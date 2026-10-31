import type { HeaderNotification } from "./notification"
import { useCallback, useState } from "react"
import { isDesktop } from "@/lib/desktop"
import { SearchDialog } from "../search"
import { BoardNav } from "./board-nav"
import { DateTime } from "./date-time"
import { TitleIsland } from "./title-island"
import { UserMenu } from "./user-menu"

export function Header() {
  const [notification, setNotification] = useState<HeaderNotification | null>(null)
  const dismissNotification = useCallback(() => setNotification(null), [])

  return (
    // Only interactive islands and the desktop drag region receive pointer events.
    <header className="sticky top-0 inset-x-0 z-50 shrink-0 px-4 py-6 pointer-events-none sm:px-8">
      {isDesktop() && (
        <div
          aria-hidden="true"
          className="[--app-region:drag] absolute inset-x-0 top-0 h-6 cursor-default pointer-events-auto select-none"
        />
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[2.75rem_auto] items-center gap-2 md:h-11 md:grid-rows-1">
        {/* Left Section */}
        <div className="col-span-3 row-start-2 flex min-w-0 items-center justify-center md:col-span-1 md:col-start-1 md:row-start-1 md:justify-end md:pr-12">
          <BoardNav onNotify={setNotification} />
        </div>

        <div className="col-start-1 row-start-1 justify-self-end">
          <SearchDialog />
        </div>

        {/* Center Section - Title Island */}
        <div className="col-start-2 row-start-1">
          <TitleIsland
            width={150}
            notification={notification}
            onDismissNotification={dismissNotification}
          />
        </div>

        {/* Right Section - DateTime, User */}
        <div className="col-start-3 row-start-1 flex min-w-0 items-center justify-start gap-2">
          <DateTime className="max-md:hidden" />
          <UserMenu />
        </div>
      </div>
    </header>
  )
}
