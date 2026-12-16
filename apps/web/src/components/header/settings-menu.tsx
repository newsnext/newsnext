import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "@newsnext/ui/components/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { useI18n } from "@/hooks/use-i18n"
import { getDaemonBackend, isLoopbackDaemon, selectDaemonBackend } from "@/lib/daemon"
import { openSettings } from "@/lib/settings/navigation"
import { PhArrowCircleLeft, PhGear, PhMonitor } from "../icons/ph"

function SettingsIcon(props: { pending: boolean }) {
  return (
    <span class="relative">
      <PhGear class="size-5" />
      {props.pending && <span aria-hidden="true" class="absolute -right-1 -top-1 size-2 rounded-full bg-theme-500 ring-2 ring-background" />}
    </span>
  )
}

export function SettingsMenu(props: { hosted?: boolean, onRefresh?: () => void }) {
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
            {props.onRefresh && <DialogClose type="button" class={buttonClassName()} onClick={() => props.onRefresh?.()}>{i18n.t("refresh")}</DialogClose>}
            {props.hosted && <Button onClick={selectDaemonBackend}>{i18n.t("backendSwitch")}</Button>}
            <DialogClose type="button" class={buttonClassName({ variant: "secondary" })}>{i18n.t("close")}</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  if (!props.hosted) {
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
          <DropdownMenuItem onSelect={() => props.onRefresh?.()}>
            <PhArrowCircleLeft class="rotate-90" />
            {i18n.t("refresh")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={selectDaemonBackend}>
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
