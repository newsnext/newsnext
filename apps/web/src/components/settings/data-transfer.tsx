import type { JSX } from "@solidjs/web"
import type { StaticMessageKey } from "@/lib/i18n"
import type { PersistedPortableSliceId } from "@/lib/settings"
import { Button } from "@newsnext/ui/components/button"
import { Checkbox } from "@newsnext/ui/components/checkbox"
import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useParams } from "@tanstack/solid-router"
import { createMemo, createSignal } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { ConfirmDestructiveButton } from "@/components/common/confirm-destructive-button"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { DEFAULT_BOARD_COLOR } from "@/lib/board"
import { hasPersistedUserDataSlice, invalidateFeedRequests, parsePersistedDataExport, PERSISTED_PORTABLE_SLICE_IDS, selectPersistedUserData, serializePersistedDataExport } from "@/lib/settings"
import { handleThemeModeSwitch, handleThemeSwitch } from "@/lib/utils/swith-theme"
import { clearPersistedUserData as storeClearPersistedUserData, importPersistedUserData as storeImportPersistedUserData, persistedUserData as storePersistedUserData } from "@/store/persisted-data"

const DATA_SLICE_OPTIONS: Array<{
  descriptionKey: StaticMessageKey
  id: PersistedPortableSliceId
  labelKey: StaticMessageKey
}> = [
  {
    id: "settings",
    labelKey: "settings",
    descriptionKey: "settingsDataDescription",
  },
  {
    id: "boards",
    labelKey: "boards",
    descriptionKey: "boardsDataDescription",
  },
]
interface TransferStatus {
  kind: "error" | "success"
  message: string
}
export function DataTransferSettings(props: {
  children?: JSX.Element
  onCleared: () => void
}): JSX.Element {
  const i18n = useI18n()
  const data = storePersistedUserData
  const clearPersistedData = storeClearPersistedUserData
  const importData = storeImportPersistedUserData
  const navigate = useNavigate()
  const routeParams = useParams({ strict: false }) as {
    boardId?: string
  }
  const queryClient = useQueryClient()
  const fileInputRef = { current: null as HTMLInputElement | null }
  const [selectedSliceIds, setSelectedSliceIds] = createSignal<PersistedPortableSliceId[]>((() => [...PERSISTED_PORTABLE_SLICE_IDS])())
  const [status, setStatus] = createSignal<TransferStatus>()
  const clearAction = useAsyncAction(() => i18n.t("clearUserDataFailed"))
  const hasSelection = createMemo(() => selectedSliceIds().length > 0)
  function setSliceSelected(sliceId: PersistedPortableSliceId, selected: boolean): void {
    setSelectedSliceIds(current => selected
      ? current.includes(sliceId) ? current : [...current, sliceId]
      : current.filter(id => id !== sliceId))
    setStatus(undefined)
  }
  function handleExport(): void {
    const serialized = serializePersistedDataExport(data(), selectedSliceIds())
    const url = URL.createObjectURL(new Blob([serialized], { type: "application/json" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `newsnext-data-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
    setStatus({
      kind: "success",
      message: i18n.t("exportedData", { items: formatSliceList(selectedSliceIds(), i18n.t) }),
    })
  }
  async function handleImport(event: (Event & {
    currentTarget: HTMLInputElement
    target: HTMLInputElement
  })): Promise<void> {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) {
      return
    }
    try {
      const imported = parsePersistedDataExport(await file.text())
      if (!imported) {
        setStatus({ kind: "error", message: i18n.t("invalidDataFile") })
        return
      }
      const selectedData = selectPersistedUserData(imported.data, selectedSliceIds())
      const importedSliceIds = selectedSliceIds().filter(id => hasPersistedUserDataSlice(selectedData, id))
      if (importedSliceIds.length === 0) {
        setStatus({
          kind: "error",
          message: i18n.t("selectedDataMissing"),
        })
        return
      }
      const nextData = await importData(selectedData)
      if (routeParams.boardId && !nextData.boards[routeParams.boardId]) {
        const fallbackBoardId = nextData.boardOrder[0]
        if (fallbackBoardId) {
          await navigate({
            to: "/board/$boardId",
            params: { boardId: fallbackBoardId },
            replace: true,
          })
        }
      }
      if (selectedData.settings) {
        handleThemeModeSwitch(selectedData.settings.appearance.themeMode)
      }
      setStatus({
        kind: "success",
        message: i18n.t("importedData", { items: formatSliceList(importedSliceIds, i18n.t) }),
      })
    } catch {
      setStatus({ kind: "error", message: i18n.t("readDataFailed") })
    } finally {
      input.value = ""
    }
  }
  async function handleClear(): Promise<void> {
    await clearAction.run(async () => {
      await invalidateFeedRequests()
      const clearedData = await clearPersistedData(i18n.t("myBoard"))
      queryClient.clear()
      handleThemeModeSwitch("system")
      handleThemeSwitch(DEFAULT_BOARD_COLOR)
      const boardId = clearedData.boardOrder[0]
      if (!boardId)
        throw new Error("NewsNext must keep at least one Board")
      await navigate({
        to: "/board/$boardId",
        params: { boardId },
        replace: true,
      })
      props.onCleared()
    })
  }
  return (
    <div class="space-y-6">
      <ConfigSection title={i18n.t("importExport")} description={i18n.t("importExportDescription")} surfaceClassName="gap-5 p-4">
        <div class="space-y-4">
          {DATA_SLICE_OPTIONS.map(option => (
            <label class="flex items-start gap-3">
              <Checkbox checked={selectedSliceIds().includes(option.id)} onCheckedChange={checked => setSliceSelected(option.id, checked)} class="mt-0.5" />
              <span class="space-y-0.5">
                <span class="block text-sm font-medium">{i18n.t(option.labelKey)}</span>
                <span class="block text-sm leading-5 text-muted-foreground">
                  {i18n.t(option.descriptionKey)}
                </span>
              </span>
            </label>
          ))}
        </div>

        <div class="flex flex-wrap gap-2 border-t border-border/60 pt-4">
          <Button type="button" size="sm" disabled={!hasSelection()} onClick={handleExport}>
            {i18n.t("exportSelected")}
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={!hasSelection()} onClick={() => fileInputRef.current?.click()}>
            {i18n.t("importSelected")}
          </Button>
          <input
            ref={(element) => {
              fileInputRef.current = element
            }}
            type="file"
            accept="application/json,.json"
            class="sr-only"
            onInput={event => void handleImport(event)}
          />
        </div>

        {status() && (
          <p
            role={status()!.kind === "error" ? "alert" : "status"}
            class={status()!.kind === "error"
              ? "text-sm text-destructive"
              : "text-sm text-muted-foreground"}
          >
            {status()!.message}
          </p>
        )}
      </ConfigSection>

      {props.children}

      <ConfigSection title={i18n.t("clearData")} description={i18n.t("clearDataDescription")} surfaceClassName="p-4">
        <ConfirmDestructiveButton type="button" size="sm" label={i18n.t("clearAllData")} confirmLabel={i18n.t("confirmClear")} pending={clearAction.isPending} pendingLabel={i18n.t("clearing")} onArm={clearAction.resetError} onConfirm={handleClear} />
        {clearAction.error && (
          <p role="alert" class="text-sm text-destructive">
            {clearAction.error}
          </p>
        )}
      </ConfigSection>
    </div>
  )
}
function formatSliceList(sliceIds: readonly PersistedPortableSliceId[], t: (key: StaticMessageKey) => string): string {
  return sliceIds
    .map((id) => {
      const labelKey = DATA_SLICE_OPTIONS.find(option => option.id === id)?.labelKey
      return labelKey ? t(labelKey) : id
    })
    .join(", ")
}
