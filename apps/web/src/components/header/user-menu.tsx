import type { SettingsTabId } from "../settings"
import { isSettingsTabId } from "@newsnext/application/settings/persisted-settings"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@newsnext/ui/components/dropdown-menu"
import { cn } from "@newsnext/ui/lib/utils"
import { useHotkey } from "@tanstack/react-hotkeys"
import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useLayoutEffect, useState } from "react"
import { useI18n } from "@/hooks/use-i18n"
import { isDesktop } from "@/lib/desktop"
import { desktopSettingsQuery, subscribeToDesktopSettings } from "@/lib/desktop-settings"
import { Desktop, events } from "@/lib/mygo.gen"
import { consumeSettingsOpenRequest, subscribeToSettingsOpenRequests } from "@/lib/settings"
import { PhGear, PhUser } from "../icons/ph"
import { SettingsModal } from "../settings"

const initialSettingsTab = consumeSettingsOpenRequest()

export function UserMenu() {
  const { t } = useI18n()
  const client = useQueryClient()
  const [isSettingsOpen, setIsSettingsOpen] = useState(Boolean(initialSettingsTab))
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>(initialSettingsTab ?? "general")

  const changeSettingsOpen = useCallback((open: boolean): void => {
    setIsSettingsOpen(open)
    if (isDesktop()) void Desktop.setSettingsVisible(open).catch(console.error)
  }, [])
  const openSettings = useCallback((tab: SettingsTabId = "general"): void => {
    setSettingsTab(tab)
    changeSettingsOpen(true)
  }, [changeSettingsOpen])

  useLayoutEffect(() => subscribeToSettingsOpenRequests(openSettings), [openSettings])
  useLayoutEffect(() => {
    if (!isDesktop()) return
    let active = true
    let received = false
    const offState = subscribeToDesktopSettings(client)
    const off = events.desktopSettingsRequested.on((tab) => {
      if (active && isSettingsTabId(tab)) {
        received = true
        openSettings(tab)
      }
    })
    if (initialSettingsTab) void Desktop.setSettingsVisible(true).catch(console.error)
    void client.fetchQuery({ ...desktopSettingsQuery(client), staleTime: 0 }).then((state) => {
      if (active && !received && state.openRequested && isSettingsTabId(state.tab)) openSettings(state.tab)
    }).catch(console.error)
    return () => {
      active = false
      off()
      offState()
    }
  }, [client, openSettings])

  useHotkey("Mod+,", () => openSettings(), {
    enabled: !isDesktop(),
    requireReset: true,
    meta: { name: t("settings") },
  })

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
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <SettingsModal
        initialTab={settingsTab}
        open={isSettingsOpen}
        onOpenChange={changeSettingsOpen}
      />
    </>
  )
}
