import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "@newsnext/ui/components/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { PhArrowClockwise, PhGear, PhMonitor } from "@newsnext/ui/components/icons"
import { useI18n } from "@/hooks/use-i18n"
import { getDaemonBackend, isLoopbackDaemon } from "@/lib/daemon"
import { openSettings } from "@/lib/settings/navigation"

function SettingsIcon(props: { pending: boolean }) {
  return (
    <span class="relative">
      <PhGear class="size-5" />
      {props.pending && <span aria-hidden="true" class="absolute -right-1 -top-1 size-2 rounded-full bg-theme-500 ring-2 ring-background" />}
    </span>
  )
}

export function SettingsMenu(props: { onSwitch?: () => void, onRefresh?: () => void }) {
  const i18n = useI18n()
  const address = new URL(getDaemonBackend()).host
  const settings = () => void openSettings().catch(console.error)
  const local = isLoopbackDaemon()
  const title = () => `${i18n.t(local ? "settings" : "backendAddress")} · ${address}`
  const label = () => {
    const name = i18n.t(local ? "settings" : "backendConnection")
    return props.onRefresh ? `${name} · ${i18n.t("updateReady")}` : name
  }
  const triggerClass = buttonClassName({ variant: "ghost", size: "icon", class: "island-pill size-10" })
  if (!local) {
    return (
      <Dialog>
        <DialogTrigger type="button" class={triggerClass} title={title()} aria-label={label()}>
          <SettingsIcon pending={!!props.onRefresh} />
        </DialogTrigger>
        <DialogContent surfaceClassName="gap-3 p-5">
          <DialogTitle>{i18n.t("backendConnection")}</DialogTitle>
          <div class="break-all text-sm">{address}</div>
          <DialogDescription>{i18n.t("settingsOnHost")}</DialogDescription>
          <DialogFooter class="mt-2">
            <DialogClose type="button" class={buttonClassName({ variant: "ghost", class: "hover:bg-foreground/5" })}>{i18n.t("close")}</DialogClose>
            {props.onRefresh && <DialogClose type="button" class={buttonClassName({ variant: props.onSwitch ? "secondary" : "default" })} onClick={props.onRefresh}>{i18n.t("refresh")}</DialogClose>}
            {props.onSwitch && <Button onClick={props.onSwitch}>{i18n.t("backendSwitch")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  if (!props.onSwitch) {
    return (
      <Button variant="ghost" size="icon" class="island-pill size-10" title={title()} aria-label={i18n.t("settings")} onClick={settings}>
        <PhGear class="size-5" />
      </Button>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger type="button" class={triggerClass} title={title()} aria-label={label()}>
        <SettingsIcon pending={!!props.onRefresh} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {props.onRefresh && (
          <DropdownMenuItem onSelect={props.onRefresh}>
            <PhArrowClockwise />
            {i18n.t("refresh")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={props.onSwitch}>
          <PhMonitor />
          {i18n.t("backendSwitch")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={settings}>
          <PhGear />
          {i18n.t("settings")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
