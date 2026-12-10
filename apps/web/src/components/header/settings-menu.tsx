import { Button } from "@newsnext/ui/components/button"
import { useI18n } from "@/hooks/use-i18n"
import { openSettings } from "@/lib/settings/navigation"
import { PhGear } from "../icons/ph"

export function SettingsMenu() {
  const i18n = useI18n()
  return (
    <Button variant="ghost" size="icon" class="island-pill size-10" title={i18n.t("settings")} aria-label={i18n.t("settings")} onClick={() => void openSettings().catch(console.error)}>
      <PhGear class="size-5" />
    </Button>
  )
}
