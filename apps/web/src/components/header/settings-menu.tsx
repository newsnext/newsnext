import type { SettingsTabId } from "../settings"
import { isSettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { Button } from "@newsnext/ui/components/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useSearch } from "@tanstack/solid-router"
import { createEffect, createSignal, For } from "solid-js"
import { useHotkey } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { isDesktop } from "@/lib/desktop/index"
import { desktopSettingsQuery, subscribeToDesktopSettings } from "@/lib/desktop/settings"
import { Desktop, events } from "@/lib/mygo.gen"
import { SETTINGS_TABS } from "@/lib/settings/tabs"
import { PhGear } from "../icons/ph"
import { SettingsModal } from "../settings"

export function SettingsMenu() {
  let trigger: HTMLButtonElement | undefined
  const i18n = useI18n()
  const client = useQueryClient()
  const navigate = useNavigate()
  const search = useSearch({ strict: false })
  const [isSettingsOpen, setIsSettingsOpen] = createSignal(false)
  const [settingsTab, setSettingsTab] = createSignal<SettingsTabId>("general")
  const changeSettingsOpen = (open: boolean): void => {
    setIsSettingsOpen(open)
    if (isDesktop())
      void Desktop.setSettingsVisible(open).catch(console.error)
  }
  const openSettings = (tab: SettingsTabId = "general"): void => {
    setSettingsTab(tab)
    changeSettingsOpen(true)
  }
  createEffect(() => search().settings, (tab) => {
    if (!tab)
      return
    openSettings(tab)
    void navigate({ to: ".", search: previous => ({ ...previous, settings: undefined }), replace: true })
  })
  createEffect(() => [client, openSettings] as const, ([currentClient, currentOpenSettings]) => {
    if (!isDesktop())
      return
    let active = true
    let received = false
    const offState = subscribeToDesktopSettings(currentClient)
    const off = events.desktopSettingsRequested.on((tab) => {
      if (active && isSettingsTabId(tab)) {
        received = true
        currentOpenSettings(tab)
      }
    })
    void currentClient.fetchQuery({ ...desktopSettingsQuery(currentClient), staleTime: 0 }).then((state) => {
      if (active && !received && state.openRequested && isSettingsTabId(state.tab))
        currentOpenSettings(state.tab)
    }).catch(console.error)
    return () => {
      active = false
      off()
      offState()
    }
  })
  useHotkey(() => "Mod+,", () => openSettings(), {
    enabled: !isDesktop(),
    requireReset: true,
    get meta() {
      return { name: i18n.t("settings") }
    },
  })
  return (
    <>
      <DropdownMenu placement="bottom-end">
        <DropdownMenuTrigger
          as={Button}
          variant="ghost"
          size="icon"
          ref={(node: HTMLButtonElement) => {
            trigger = node
          }}
          class="island-pill size-10"
          title={i18n.t("settings")}
          aria-label={i18n.t("settings")}
        >
          <PhGear class="size-5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <For each={SETTINGS_TABS}>
            {tab => (
              <DropdownMenuItem onClick={() => {
                // The menu item disappears; retain its trigger as the dialog's focus origin.
                trigger?.focus({ preventScroll: true })
                openSettings(tab.id)
              }}
              >
                {i18n.t(tab.labelKey)}
              </DropdownMenuItem>
            )}
          </For>
        </DropdownMenuContent>
      </DropdownMenu>

      <SettingsModal initialTab={settingsTab()} open={isSettingsOpen()} onOpenChange={changeSettingsOpen} />
    </>
  )
}
