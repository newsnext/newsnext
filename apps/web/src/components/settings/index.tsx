import type { JSX } from "@solidjs/web"
import type { LocalePreference } from "@/lib/i18n"
import type { SettingsTabId } from "@/lib/settings"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { TabsContent } from "@newsnext/ui/components/tabs"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { createEffect, createMemo, For } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"
import { isDesktop } from "@/lib/desktop/index"
import { Desktop } from "@/lib/mygo.gen"
import { boards as storeBoards } from "@/store/board"
import { linkOpening, setLinkOpening, defaultBoardId as storeDefaultBoardId, setDefaultBoardId as storeSetDefaultBoardId, setSettingsTab as storeSetSettingsTab, setThemeMode as storeSetThemeMode, settingsSaveError as storeSettingsSaveError, settingsTab as storeSettingsTab, themeMode as storeThemeMode } from "@/store/settings"
import { ThemeModeSelector } from "../theme-mode-selector"
import { ConnectionsSettings } from "./connections"
import { DataTransferSettings } from "./data-transfer"
import { FeedIconSettings } from "./feed-icon"
import { SettingsModalShell } from "./modal-shell"
import { DesktopAppSettings } from "./native-settings"
import { ShortcutsSettings } from "./shortcuts"
import { FeedsSettings } from "./sources"
import { TypographySettings } from "./typography"

const LAST_USED_BOARD_VALUE = "__last_used__"
export type { SettingsTabId } from "@/lib/settings"
export function SettingsModal(props: {
  initialTab?: SettingsTabId
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return <SettingsModalContent initialTab={props.initialTab} open={props.open} onOpenChange={props.onOpenChange} />
}
function SettingsModalContent(props: {
  initialTab?: SettingsTabId
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [activeTab, setActiveTab] = [storeSettingsTab, storeSetSettingsTab]
  const desktop = isDesktop()
  createEffect(() => [props.open, props.initialTab, setActiveTab] as const, ([open, currentInitialTab, currentSetActiveTab]) => {
    if (open && currentInitialTab) {
      currentSetActiveTab(currentInitialTab)
    }
  })
  createEffect(() => [activeTab(), desktop, props.open] as const, ([currentActiveTab, currentDesktop, currentOpen]) => {
    if (currentDesktop && currentOpen)
      void Desktop.selectSettingsTab(currentActiveTab).catch(console.error)
  })
  return (
    <SettingsModalShell activeTab={activeTab()} open={props.open} onOpenChange={props.onOpenChange} onTabChange={setActiveTab}>
      <SettingsSaveError />
      <TabsContent value="general">
        <div class="space-y-6">
          <GeneralSettings />
          <ShortcutsSettings />
          {desktop && <DesktopAppSettings section="general" />}
        </div>
      </TabsContent>
      <TabsContent value="appearance"><AppearanceSettings /></TabsContent>
      <TabsContent value="sources" class="h-full min-h-0"><FeedsSettings /></TabsContent>
      <TabsContent value="connections"><ConnectionsSettings>{desktop && <DesktopAppSettings section="connections" />}</ConnectionsSettings></TabsContent>
      <TabsContent value="data">
        <DataTransferSettings onCleared={() => props.onOpenChange(false)}>{desktop && <DesktopAppSettings section="data" />}</DataTransferSettings>
      </TabsContent>
    </SettingsModalShell>
  )
}
function SettingsSaveError() {
  const failed = storeSettingsSaveError
  const i18n = useI18n()
  return <>{failed() && <p role="alert" class="mb-4 text-sm text-destructive">{i18n.t("settingsSaveFailed")}</p>}</>
}
function GeneralSettings() {
  const i18n = useI18n()
  const boards = storeBoards
  const [defaultBoardId, setDefaultBoardId] = [storeDefaultBoardId, storeSetDefaultBoardId]
  const selectedValue = createMemo(() => defaultBoardId() ?? LAST_USED_BOARD_VALUE)
  return (
    <div class="space-y-6">
      <ConfigSection title={i18n.t("language")}>
        <LanguageSelector value={i18n.preference} onValueChange={i18n.setPreference} />
      </ConfigSection>
      {isDesktop() && (
        <ConfigSection title={i18n.t("linkOpening")} description={i18n.t("linkOpeningShiftHint")}>
          <RadioGroup aria-label={i18n.t("linkOpening")} variant="segmented" value={linkOpening()} onValueChange={setLinkOpening}>
            <RadioGroupItem value="peek">{i18n.t("linkOpeningPeek")}</RadioGroupItem>
            <RadioGroupItem value="system">{i18n.t("linkOpeningSystem")}</RadioGroupItem>
          </RadioGroup>
        </ConfigSection>
      )}
      <ConfigSection title={i18n.t("boardDefault")}>
        <RadioGroup
          aria-label={i18n.t("boardDefault")}
          variant="segmented"
          class="max-w-full min-w-0 overflow-hidden"
          value={selectedValue()}
          onValueChange={(value: string) => {
            setDefaultBoardId(value === LAST_USED_BOARD_VALUE ? null : value)
          }}
        >
          <div ref={overlayScrollbarsRef()} class="flex min-w-0 items-center gap-1 overflow-x-auto">
            <For each={boards()} keyed={board => board.id}>
              {board => (
                <RadioGroupItem value={board().id} class="shrink-0">
                  {board().name}
                </RadioGroupItem>
              )}
            </For>
          </div>
          <RadioGroupItem value={LAST_USED_BOARD_VALUE} class="shrink-0">
            {i18n.t("boardLastOpened")}
          </RadioGroupItem>
        </RadioGroup>
      </ConfigSection>
    </div>
  )
}
function AppearanceSettings() {
  const i18n = useI18n()
  const [themeMode, setThemeMode] = [storeThemeMode, storeSetThemeMode]
  return (
    <div class="space-y-6">
      <ConfigSection title={i18n.t("themeMode")}><ThemeModeSelector value={themeMode()} onValueChange={setThemeMode} /></ConfigSection>
      {isDesktop() && <TypographySettings />}
      {isDesktop() && <DesktopAppSettings section="appearance" />}
      <FeedIconSettings />
    </div>
  )
}
function LanguageSelector(props: {
  value: LocalePreference
  onValueChange: (value: LocalePreference) => void
}): JSX.Element {
  const i18n = useI18n()
  return (
    <RadioGroup aria-label={i18n.t("language")} variant="segmented" ref={overlayScrollbarsRef()} class="max-w-full overflow-x-auto" value={props.value} onValueChange={props.onValueChange}>
      <RadioGroupItem value="system" class="shrink-0">{i18n.t("systemLanguage")}</RadioGroupItem>
      <RadioGroupItem value="zh-CN" class="shrink-0">简体中文</RadioGroupItem>
      <RadioGroupItem value="zh-TW" class="shrink-0">繁體中文</RadioGroupItem>
      <RadioGroupItem value="en" class="shrink-0">English</RadioGroupItem>
    </RadioGroup>
  )
}
