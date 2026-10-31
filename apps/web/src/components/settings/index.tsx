import type { LocalePreference } from "@/lib/i18n"
import type { SettingsTabId } from "@/lib/settings"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { TabsContent } from "@newsnext/ui/components/tabs"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { useAtom, useAtomValue } from "jotai"
import { useEffect } from "react"
import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"
import { isDesktop } from "@/lib/desktop"
import { Desktop } from "@/lib/mygo.gen"
import { boardsAtom } from "@/store/board"
import {
  defaultBoardIdAtom,
  settingsSaveErrorAtom,
  settingsTabAtom,
  themeModeAtom,
} from "@/store/settings"
import { ThemeModeSelector } from "../theme-mode-selector"
import { ConnectionsSettings } from "./connections"
import { DataTransferSettings } from "./data-transfer"
import { DesktopAppSettings } from "./desktop"
import { FeedIconSettings } from "./feed-icon"
import { SettingsModalShell } from "./modal-shell"
import { ShortcutsSettings } from "./shortcuts"
import { FeedsSettings } from "./sources"

const LAST_USED_BOARD_VALUE = "__last_used__"

export type { SettingsTabId } from "@/lib/settings"

export function SettingsModal({
  initialTab,
  open,
  onOpenChange,
}: {
  initialTab?: SettingsTabId
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const resetKey = `${open}:${initialTab ?? "saved"}`
  return (
    <SettingsModalContent
      key={resetKey}
      initialTab={initialTab}
      open={open}
      onOpenChange={onOpenChange}
    />
  )
}

function SettingsModalContent({
  initialTab,
  open,
  onOpenChange,
}: {
  initialTab?: SettingsTabId
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [activeTab, setActiveTab] = useAtom(settingsTabAtom)
  const desktop = isDesktop()

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab)
    }
  }, [initialTab, setActiveTab])

  useEffect(() => {
    if (desktop && open) void Desktop.selectSettingsTab(activeTab).catch(console.error)
  }, [activeTab, desktop, open])

  return (
    <SettingsModalShell
      activeTab={activeTab}
      open={open}
      onOpenChange={onOpenChange}
      onTabChange={setActiveTab}
    >
      <SettingsSaveError />
      <TabsContent value="general">
        <div className="space-y-6">
          <GeneralSettings />
          <ShortcutsSettings />
          {desktop && <DesktopAppSettings section="general" />}
        </div>
      </TabsContent>
      <TabsContent value="appearance"><AppearanceSettings /></TabsContent>
      <TabsContent value="sources" className="h-full min-h-0"><FeedsSettings /></TabsContent>
      <TabsContent value="connections"><ConnectionsSettings>{desktop && <DesktopAppSettings section="connections" />}</ConnectionsSettings></TabsContent>
      <TabsContent value="data">
        <DataTransferSettings onCleared={() => onOpenChange(false)}>{desktop && <DesktopAppSettings section="data" />}</DataTransferSettings>
      </TabsContent>
    </SettingsModalShell>
  )
}

function SettingsSaveError() {
  const failed = useAtomValue(settingsSaveErrorAtom)
  const { t } = useI18n()
  return failed ? <p role="alert" className="mb-4 text-sm text-destructive">{t("settingsSaveFailed")}</p> : null
}

function GeneralSettings() {
  const { preference, setPreference, t } = useI18n()
  const boards = useAtomValue(boardsAtom)
  const [defaultBoardId, setDefaultBoardId] = useAtom(defaultBoardIdAtom)
  const selectedValue = defaultBoardId ?? LAST_USED_BOARD_VALUE

  return (
    <div className="space-y-6">
      <ConfigSection title={t("language")}>
        <LanguageSelector value={preference} onValueChange={setPreference} />
      </ConfigSection>
      <ConfigSection title={t("boardDefault")}>
        <RadioGroup
          aria-label={t("boardDefault")}
          variant="segmented"
          className="max-w-full min-w-0 overflow-hidden"
          value={selectedValue}
          onValueChange={(value: string) => {
            setDefaultBoardId(value === LAST_USED_BOARD_VALUE ? null : value)
          }}
        >
          <div ref={overlayScrollbarsRef} className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {boards.map(board => (
              <RadioGroupItem key={board.id} value={board.id} className="shrink-0">
                {board.name}
              </RadioGroupItem>
            ))}
          </div>
          <RadioGroupItem value={LAST_USED_BOARD_VALUE} className="shrink-0">
            {t("boardLastOpened")}
          </RadioGroupItem>
        </RadioGroup>
      </ConfigSection>
    </div>
  )
}

function AppearanceSettings() {
  const { t } = useI18n()
  const [themeMode, setThemeMode] = useAtom(themeModeAtom)
  return (
    <div className="space-y-6">
      <ConfigSection title={t("themeMode")}><ThemeModeSelector value={themeMode} onValueChange={setThemeMode} /></ConfigSection>
      {isDesktop() && <DesktopAppSettings section="appearance" />}
      <FeedIconSettings />
    </div>
  )
}

function LanguageSelector({ value, onValueChange }: {
  value: LocalePreference
  onValueChange: (value: LocalePreference) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <RadioGroup
      aria-label={t("language")}
      variant="segmented"
      ref={overlayScrollbarsRef}
      className="max-w-full overflow-x-auto"
      value={value}
      onValueChange={onValueChange}
    >
      <RadioGroupItem value="system" className="shrink-0">{t("systemLanguage")}</RadioGroupItem>
      <RadioGroupItem value="zh-CN" className="shrink-0">简体中文</RadioGroupItem>
      <RadioGroupItem value="zh-TW" className="shrink-0">繁體中文</RadioGroupItem>
      <RadioGroupItem value="en" className="shrink-0">English</RadioGroupItem>
    </RadioGroup>
  )
}
