import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { For } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { isDesktop } from "@/lib/desktop/index"
import { openSettings } from "@/lib/settings/navigation"
import { SETTINGS_TABS } from "@/lib/settings/tabs"
import { PhGear } from "../icons/ph"

export function SettingsMenu() {
  const i18n = useI18n()
  return isDesktop()
    ? <DesktopSettingsMenu />
    : (
        <Button variant="ghost" size="icon" class="island-pill size-10" title={i18n.t("settings")} aria-label={i18n.t("settings")} onClick={() => void openSettings().catch(console.error)}>
          <PhGear class="size-5" />
        </Button>
      )
}
function DesktopSettingsMenu() {
  const i18n = useI18n()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger class={buttonClassName({ variant: "ghost", size: "icon", class: "island-pill size-10" })} title={i18n.t("settings")} aria-label={i18n.t("settings")}>
        <PhGear class="size-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <For each={SETTINGS_TABS}>
          {tab => <DropdownMenuItem onSelect={() => void openSettings(tab.id).catch(console.error)}>{i18n.t(tab.labelKey)}</DropdownMenuItem>}
        </For>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
