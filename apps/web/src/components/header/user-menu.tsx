import type { SettingsTabId } from "../settings"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@newsnext/ui/components/dropdown-menu"
import { cn } from "@newsnext/ui/lib/utils"
import { useHotkey } from "@tanstack/react-hotkeys"
import { useLayoutEffect, useState } from "react"
import { useI18n } from "@/hooks/use-i18n"
import { isDesktop, openDesktopSettings } from "@/lib/desktop"
import { consumeSettingsOpenRequest, subscribeToSettingsOpenRequests } from "@/lib/settings"
import { PhGear, PhUser } from "../icons/ph"
import { SettingsModal } from "../settings"

const initialSettingsTab = consumeSettingsOpenRequest()

export function UserMenu() {
  const { t } = useI18n()
  const [isSettingsOpen, setIsSettingsOpen] = useState(Boolean(initialSettingsTab))
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>(initialSettingsTab ?? "general")

  useLayoutEffect(() => subscribeToSettingsOpenRequests(openSettings), [])

  useHotkey("Mod+,", () => openSettings(), {
    enabled: !isDesktop(),
    requireReset: true,
    meta: { name: t("settings") },
  })

  function openSettings(tab: SettingsTabId = "general"): void {
    setSettingsTab(tab)
    setIsSettingsOpen(true)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex size-10 items-center justify-center rounded-full text-primary-foreground font-semibold text-base pointer-events-auto outline-none focus-visible:ring-2 focus-visible:ring-theme-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            "island-pill bg-linear-to-br from-theme-400 to-theme-600 hover:from-theme-500 hover:to-theme-700",
          )}
          title={t("settings")}
        >
          <PhUser className="size-5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => openSettings()}>
              <PhGear className="size-4" />
              {t("settings")}
            </DropdownMenuItem>
            {isDesktop() && (
              <DropdownMenuItem onClick={() => void openDesktopSettings().catch(console.error)}>
                <PhGear className="size-4" />
                {t("desktopSettings")}
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <SettingsModal
        initialTab={settingsTab}
        open={isSettingsOpen}
        onOpenChange={setIsSettingsOpen}
      />
    </>
  )
}
