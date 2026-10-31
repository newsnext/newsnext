import type { ReactNode } from "react"
import iconSvg from "@newsnext/ui/assets/brand/icon.svg?raw"
import { Button } from "@newsnext/ui/components/button"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { Switch } from "@newsnext/ui/components/switch"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { desktopSettingsQuery } from "@/lib/desktop-settings"
import { messagesIn } from "@/lib/locales"
import { Desktop } from "@/lib/mygo.gen"

export function DesktopAppSettings({ section }: { section: "general" | "appearance" | "connections" | "data" }) {
  const { t, locale } = useI18n()
  const tx = messagesIn(locale)
  const client = useQueryClient()
  const settings = useQuery({ ...desktopSettingsQuery(client), enabled: section !== "data" })
  const state = settings.data
  const action = useAsyncAction(t("settingsSaveFailed"))
  const run = (operation: () => Promise<void>) => {
    void action.run(operation)
  }
  const colorLabels: Record<string, string> = { red: tx.red(), pink: tx.pink(), fuchsia: tx.fuchsia(), purple: tx.purple(), indigo: tx.indigo(), blue: tx.blue(), cyan: tx.cyan(), teal: tx.teal(), green: tx.green(), amber: tx.amber(), orange: tx.orange(), slate: tx.slate() }
  let panel: ReactNode = null
  switch (section) {
    case "appearance":
      panel = state && (
        <ConfigSection title={tx.appIcon()}>
          <RadioGroup
            variant="icon"
            aria-label={tx.appIcon()}
            value={state.iconColor}
            disabled={action.isPending}
            onValueChange={value => run(() => Desktop.setIconColor(String(value)))}
            className="grid grid-cols-6 justify-items-center gap-2"
          >
            {state.icons.map((icon) => {
              const label = colorLabels[icon.id] ?? icon.id
              const source = `data:image/svg+xml,${encodeURIComponent(iconSvg.replace(/color="[^"]+"/, `color="${icon.hex}"`))}`
              return (
                <RadioGroupItem key={icon.id} value={icon.id} aria-label={label} title={label} className="relative size-10 rounded-xl p-1 outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:size-14">
                  <img src={source} alt="" className="size-full" />
                  {state.iconColor === icon.id && <span className="absolute -bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full" style={{ backgroundColor: icon.hex }} />}
                </RadioGroupItem>
              )
            })}
          </RadioGroup>
        </ConfigSection>
      )
      break
    case "connections":
      panel = state && (
        <ConfigSection title={tx.commandLineTool()} description={tx.commandLineHelp()}>
          <Button disabled={state.installing || action.isPending} onClick={() => run(() => Desktop.installCLI())}>{state.installing ? tx.installing() : tx.installCLI()}</Button>
          {state.installPath && <p className="text-xs text-muted-foreground">{tx.installed(state.installPath)}</p>}
          {state.installError && <p role="alert" className="text-xs text-destructive">{state.installError}</p>}
        </ConfigSection>
      )
      break
    case "general":
      panel = state && (
        <div className="space-y-4">
          {state.updatesAvailable && (
            <ConfigSection title={tx.updates()}>
              <div><Button variant="outline" disabled={action.isPending} onClick={() => run(() => Desktop.checkUpdates())}>{tx.checkForUpdates()}</Button></div>
              <label className="flex items-center justify-between gap-4 text-sm">
                <span>{tx.automaticChecks()}</span>
                <Switch checked={state.automaticUpdates} disabled={action.isPending} onCheckedChange={value => run(() => Desktop.setAutomaticUpdates(value))} />
              </label>
            </ConfigSection>
          )}
          <p className="px-2.5 text-xs text-muted-foreground">
            {`NewsNext ${state.version}`}
          </p>
        </div>
      )
      break
    case "data":
      panel = (
        <ConfigSection title={tx.localFiles()}>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={action.isPending} onClick={() => run(() => Desktop.openFolder("configuration"))}>{tx.configurationFolder()}</Button>
            <Button variant="outline" disabled={action.isPending} onClick={() => run(() => Desktop.openFolder("logs"))}>{tx.logs()}</Button>
          </div>
        </ConfigSection>
      )
      break
  }

  return (
    <div className="space-y-4">
      {action.error && <p role="alert" className="text-sm text-destructive">{action.error}</p>}
      {section !== "data" && !state && (
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>{settings.isError ? t("settingsLoadFailed") : tx.loadingSettings()}</p>
          {settings.isError && (
            <Button
              variant="outline"
              disabled={settings.isFetching}
              onClick={() => void settings.refetch()}
            >
              {t("retry")}
            </Button>
          )}
        </div>
      )}
      {panel}
    </div>
  )
}
