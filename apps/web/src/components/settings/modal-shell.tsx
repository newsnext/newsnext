import type { JSX } from "@solidjs/web"
import type { StaticMessageKey } from "@/lib/i18n"
import type { SettingsTabId } from "@/lib/settings"
import { ContentDialogContent, Dialog, DialogTitle } from "@newsnext/ui/components/dialog"
import { PillGroupIndicator, pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { Tabs, TabsList, TabsTrigger } from "@newsnext/ui/components/tabs"
import { initializeOverlayScrollbars, overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, createSignal, For } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"

export type { SettingsTabId } from "@/lib/settings"
interface SettingsModalShellProps {
  activeTab: SettingsTabId
  children?: JSX.Element
  open: boolean
  onOpenChange: (open: boolean) => void
  onTabChange: (tabId: SettingsTabId) => void
}
const SETTINGS_TABS: Array<{
  id: SettingsTabId
  labelKey: StaticMessageKey
}> = [
  { id: "general", labelKey: "general" },
  { id: "appearance", labelKey: "appearance" },
  { id: "sources", labelKey: "sources" },
  { id: "connections", labelKey: "integration" },
  { id: "data", labelKey: "data" },
]
export function SettingsModalShell(props: SettingsModalShellProps): JSX.Element {
  const i18n = useI18n()
  const [content, setContent] = createSignal<HTMLDivElement | null>(null, { ownedWrite: true })
  const hasListScroll = createMemo(() => props.activeTab === "sources")
  createEffect(() => [hasListScroll(), content()] as const, ([list, element]) => {
    if (!list && element)
      return initializeOverlayScrollbars(element)
  })
  createEffect(() => [props.activeTab, content()] as const, ([_activeTab, element]) => {
    element?.scrollTo({ top: 0 })
  })
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <ContentDialogContent surfaceClassName="min-h-0 py-0 pr-0">
        <DialogTitle class="sr-only">{i18n.t("preferences")}</DialogTitle>
        <Tabs
          orientation="vertical"
          value={props.activeTab}
          onValueChange={(value) => {
            const tab = SETTINGS_TABS.find(item => item.id === value)
            if (tab) {
              props.onTabChange(tab.id)
            }
          }}
          class="min-h-0 w-full min-w-0"
        >
          <div ref={overlayScrollbarsRef()} class="min-h-0 w-24 shrink-0 overflow-y-auto py-4.5 sm:w-32">
            <TabsList aria-label={i18n.t("preferences")} class="relative isolate mx-1 w-[calc(100%-0.5rem)] items-stretch gap-1 bg-transparent p-1">
              <PillGroupIndicator orientation="vertical" />
              <For each={SETTINGS_TABS}>
                {tab => (
                  <TabsTrigger value={tab.id} class={pillGroupItemClassName({ class: "z-10 h-9 rounded-full text-xs data-selected:bg-transparent data-selected:text-primary-foreground dark:data-selected:border-transparent dark:data-selected:bg-transparent dark:data-selected:text-primary-foreground sm:text-sm" })}>
                    <span class="min-w-0 truncate" title={i18n.t(tab.labelKey)}>
                      {i18n.t(tab.labelKey)}
                    </span>
                  </TabsTrigger>
                )}
              </For>
            </TabsList>
          </div>
          <div
            ref={setContent}
            class={cn("min-h-0 min-w-0 flex-1 border-l border-border/60", hasListScroll()
              ? "overflow-hidden"
              : "overflow-y-auto py-6.5 pr-6.5 pl-4 sm:py-8.5 sm:pr-8.5 sm:pl-6")}
          >
            {props.children}
          </div>
        </Tabs>
      </ContentDialogContent>
    </Dialog>
  )
}
