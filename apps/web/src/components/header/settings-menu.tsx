import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "@newsnext/ui/components/dialog"
import { useI18n } from "@/hooks/use-i18n"
import { getDaemonBackend, isLoopbackDaemon, selectDaemonBackend } from "@/lib/daemon"
import { openSettings } from "@/lib/settings/navigation"
import { PhGear } from "../icons/ph"

export function SettingsMenu() {
  const i18n = useI18n()
  const address = new URL(getDaemonBackend()).host
  if (!isLoopbackDaemon()) {
    return (
      <Dialog>
        <DialogTrigger
          type="button"
          class={buttonClassName({ variant: "ghost", size: "icon", class: "island-pill size-10" })}
          title={`${i18n.t("backendAddress")} · ${address}`}
          aria-label={i18n.t("backendConnection")}
        >
          <PhGear class="size-5" />
        </DialogTrigger>
        <DialogContent surfaceClassName="gap-3 p-5">
          <DialogTitle>{i18n.t("backendConnection")}</DialogTitle>
          <div class="break-all text-sm">{address}</div>
          <DialogDescription>{i18n.t("settingsOnHost")}</DialogDescription>
          <DialogFooter class="mt-2">
            {import.meta.env.MODE === "hosted" && <Button onClick={selectDaemonBackend}>{i18n.t("backendSwitch")}</Button>}
            <DialogClose type="button" class={buttonClassName({ variant: "secondary" })}>{i18n.t("close")}</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <Button variant="ghost" size="icon" class="island-pill size-10" title={`${i18n.t("settings")} · ${address}`} aria-label={i18n.t("settings")} onClick={() => void openSettings().catch(console.error)}>
      <PhGear class="size-5" />
    </Button>
  )
}
