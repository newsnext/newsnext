import iconSvg from "@newsnext/ui/assets/brand/icon.svg?raw"
import { Button } from "@newsnext/ui/components/button"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { Switch } from "@newsnext/ui/components/switch"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createMemo, For, Match, Show, Switch as SwitchSection } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { desktopSettingsQuery } from "@/lib/desktop/settings"
import { displayQuery } from "@/lib/display-query"
import { messagesIn } from "@/lib/locales"
import { Desktop } from "@/lib/mygo.gen.ts"

export function DesktopAppSettings(props: {
  section: "general" | "appearance" | "connections" | "data"
}) {
  const i18n = useI18n()
  const tx = createMemo(() => messagesIn(i18n.locale))
  const client = useQueryClient()
  const settings = displayQuery(useQuery(() => ({ ...desktopSettingsQuery(client), enabled: props.section !== "data" })))
  const state = createMemo(() => settings.data)
  const action = useAsyncAction(() => i18n.t("settingsSaveFailed"))
  const run = (operation: () => Promise<void>) => {
    void action.run(operation)
  }
  const colorLabels = createMemo<Record<string, string>>(() => ({ red: tx().red(), pink: tx().pink(), fuchsia: tx().fuchsia(), purple: tx().purple(), indigo: tx().indigo(), blue: tx().blue(), cyan: tx().cyan(), teal: tx().teal(), green: tx().green(), amber: tx().amber(), orange: tx().orange(), slate: tx().slate() }))
  return (
    <div class="space-y-4">
      {action.error && <p role="alert" class="text-sm text-destructive">{action.error}</p>}
      {props.section !== "data" && !state() && (
        <div class="space-y-2 text-sm text-muted-foreground">
          <p>{settings.isError ? i18n.t("settingsLoadFailed") : tx().loadingSettings()}</p>
          {settings.isError && (
            <Button variant="secondary" disabled={settings.isFetching} onClick={() => void settings.refetch()}>
              {i18n.t("retry")}
            </Button>
          )}
        </div>
      )}
      <Show when={props.section === "data"}>
        <ConfigSection title={tx().localFiles()}>
          <div class="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={action.isPending} onClick={() => run(() => Desktop.openFolder("configuration"))}>{tx().configurationFolder()}</Button>
            <Button variant="secondary" disabled={action.isPending} onClick={() => run(() => Desktop.openFolder("logs"))}>{tx().logs()}</Button>
          </div>
        </ConfigSection>
      </Show>
      <Show when={state()}>
        {current => (
          <SwitchSection>
            <Match when={props.section === "appearance"}>
              <ConfigSection title={tx().appIcon()}>
                <RadioGroup variant="icon" aria-label={tx().appIcon()} value={current().iconColor} disabled={action.isPending} onValueChange={value => run(() => Desktop.setIconColor(String(value)))} class="grid grid-cols-6 justify-items-center gap-2">
                  <For each={current().icons} keyed={icon => icon.id}>
                    {icon => (
                      <RadioGroupItem value={icon().id} aria-label={colorLabels()[icon().id] ?? icon().id} title={colorLabels()[icon().id] ?? icon().id} class="relative size-10 rounded-xl p-1 outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:size-14">
                        <img src={`data:image/svg+xml,${encodeURIComponent(iconSvg.replace(/color="[^"]+"/, `color="${icon().hex}"`))}`} alt="" class="size-full" />
                        {current().iconColor === icon().id && <span class="absolute -bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full" style={{ "background-color": icon().hex }} />}
                      </RadioGroupItem>
                    )}
                  </For>
                </RadioGroup>
              </ConfigSection>
            </Match>
            <Match when={props.section === "connections"}>
              <ConfigSection title={tx().commandLineTool()} description={tx().commandLineHelp()}>
                <Button disabled={current().installing || action.isPending} onClick={() => run(() => Desktop.installCLI())}>{current().installing ? tx().installing() : tx().installCLI()}</Button>
                {current().installPath && <p class="text-xs text-muted-foreground">{tx().installed(current().installPath)}</p>}
                {current().installError && <p role="alert" class="text-xs text-destructive">{current().installError}</p>}
              </ConfigSection>
            </Match>
            <Match when={props.section === "general"}>
              <div class="space-y-4">
                {current().updatesAvailable && (
                  <ConfigSection title={tx().updates()}>
                    <div><Button variant="secondary" disabled={action.isPending} onClick={() => run(() => Desktop.checkUpdates())}>{tx().checkForUpdates()}</Button></div>
                    <label class="flex items-center justify-between gap-4 text-sm">
                      <span>{tx().automaticChecks()}</span>
                      <Switch checked={current().automaticUpdates} disabled={action.isPending} onCheckedChange={value => run(() => Desktop.setAutomaticUpdates(value))} />
                    </label>
                  </ConfigSection>
                )}
                <p class="px-2.5 text-xs text-muted-foreground">{`NewsNext ${current().version}`}</p>
              </div>
            </Match>
          </SwitchSection>
        )}
      </Show>
    </div>
  )
}
