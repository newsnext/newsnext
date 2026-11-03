import type { JSX } from "@solidjs/web"
import type { Hotkey } from "@tanstack/hotkeys"
import type { StaticMessageKey } from "@/lib/i18n"
import type { ShortcutId } from "@/lib/settings"
import { Button } from "@newsnext/ui/components/button"
import { Card, CardContent } from "@newsnext/ui/components/card"
import { cn } from "@newsnext/ui/lib/utils"
import { formatForDisplay } from "@tanstack/hotkeys"
import { createMemo, createSignal } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { PhArrowCounterClockwise } from "@/components/icons/ph"
import { useHotkeyRecorder } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { DEFAULT_SHORTCUT_SETTINGS, SHORTCUT_ORDER } from "@/lib/settings"
import { setShortcutSettings as storeSetShortcutSettings, shortcutSettings as storeShortcutSettings } from "@/store/settings"

const SHORTCUT_LABELS: Record<ShortcutId, StaticMessageKey> = {
  search: "search",
  toggleNextLayer: "toggleNextLayer",
}
interface ShortcutRowProps {
  hotkey: Hotkey | null
  isDefault: boolean
  isRecording: boolean
  label: string
  onRecord: () => void
  onReset: () => void
}
export function ShortcutsSettings(): JSX.Element {
  const i18n = useI18n()
  const [shortcuts, setShortcuts] = [storeShortcutSettings, storeSetShortcutSettings]
  const [editingShortcut, setEditingShortcut] = createSignal<ShortcutId | null>(null)
  const [status, setStatus] = createSignal("")
  const recorder = useHotkeyRecorder({
    get onRecord() {
      return (hotkey: import("@tanstack/hotkeys").HotkeyChord) => {
        const shortcutId = editingShortcut()
        if (!shortcutId)
          return
        const boardConflict = hotkey === "ArrowLeft" ? "previousBoard" : hotkey === "ArrowRight" ? "nextBoard" : undefined
        const conflict = hotkey
          ? SHORTCUT_ORDER.find(shortcutId => (shortcutId !== editingShortcut() && shortcuts()[shortcutId] === hotkey))
          : undefined
        const conflictLabel = boardConflict ?? (conflict ? SHORTCUT_LABELS[conflict] : undefined)
        if (conflictLabel) {
          setStatus(i18n.t("shortcutConflict", {
            hotkey: formatForDisplay(hotkey),
            label: i18n.t(conflictLabel),
          }))
          setEditingShortcut(null)
          return
        }
        setShortcuts(current => ({
          ...current,
          [shortcutId]: hotkey || null,
        }))
        setStatus("")
        setEditingShortcut(null)
      }
    },
    onClear() {
      const shortcutId = editingShortcut()
      if (shortcutId)
        setShortcuts(current => ({ ...current, [shortcutId]: null }))
      setEditingShortcut(null)
      setStatus("")
    },
    get onCancel() {
      return () => {
        setEditingShortcut(null)
        setStatus("")
      }
    },
  })
  function startRecording(shortcutId: ShortcutId): void {
    if (recorder.isRecording) {
      recorder.cancelRecording()
      if (editingShortcut() === shortcutId)
        return
    }
    setStatus("")
    setEditingShortcut(shortcutId)
    recorder.startRecording()
  }
  function resetShortcut(shortcutId: ShortcutId): void {
    setShortcuts(current => ({
      ...current,
      [shortcutId]: DEFAULT_SHORTCUT_SETTINGS[shortcutId],
    }))
  }
  return (
    <ConfigSection title={i18n.t("keyboardShortcuts")} description={i18n.t("keyboardShortcutsDescription")} surface={false}>
      <Card variant="subtle" data-shortcut-recording={recorder.isRecording ? "true" : undefined}>
        <CardContent class="@container divide-y divide-border/50 p-0">
          {SHORTCUT_ORDER.map((shortcutId) => {
            return (<ShortcutRow hotkey={shortcuts()[shortcutId]} isDefault={shortcuts()[shortcutId] === DEFAULT_SHORTCUT_SETTINGS[shortcutId]} isRecording={editingShortcut() === shortcutId && recorder.isRecording} label={i18n.t(SHORTCUT_LABELS[shortcutId])} onRecord={() => startRecording(shortcutId)} onReset={() => resetShortcut(shortcutId)} />)
          })}
        </CardContent>
      </Card>
      <p role="status" class={status() ? "px-0.5 text-xs text-destructive" : "sr-only"}>
        {status() || (recorder.isRecording ? i18n.t("recordingShortcut") : "")}
      </p>
    </ConfigSection>
  )
}
function ShortcutRow(props: ShortcutRowProps): JSX.Element {
  const i18n = useI18n()
  const displayHotkey = createMemo(() => props.hotkey ? formatForDisplay(props.hotkey) : i18n.t("notSet"))
  return (
    <div class="grid gap-3 p-3 @min-[26rem]:grid-cols-[minmax(0,1fr)_auto] @min-[26rem]:items-center">
      <div class="min-w-0">
        <p class="text-sm font-medium">{props.label}</p>
      </div>
      <div class="flex min-w-0 items-center gap-1.5 @min-[26rem]:justify-end">
        <Button
          type="button"
          variant="ghost"
          size="default"
          class={cn("island-pill h-10 w-28 max-w-full px-4", props.isRecording && "border-theme-400 ring-2 ring-theme-400/40")}
          aria-label={props.isRecording
            ? i18n.t("recordShortcut", { label: props.label })
            : i18n.t("changeShortcut", { hotkey: displayHotkey(), label: props.label })}
          aria-pressed={props.isRecording ? "true" : "false"}
          onClick={props.onRecord}
        >
          <kbd class={cn("w-full truncate text-center font-sans text-[11px] font-medium leading-none text-foreground/70", !props.hotkey && "text-muted-foreground")}>
            {displayHotkey()}
          </kbd>
        </Button>
        <Button type="button" variant="ghost" size="icon" class="size-10 island-pill" disabled={props.isDefault} aria-label={i18n.t("resetShortcut", { label: props.label })} title={i18n.t("resetShortcut", { label: props.label })} onClick={props.onReset}>
          <PhArrowCounterClockwise />
        </Button>
      </div>
    </div>
  )
}
