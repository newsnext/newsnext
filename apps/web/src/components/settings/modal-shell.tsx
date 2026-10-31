import type { ReactNode } from "react"
import type { StaticMessageKey } from "@/lib/i18n"
import type { SettingsTabId } from "@/lib/settings"
import {
  ContentDialogContent,
  Dialog,
  DialogTitle,
} from "@newsnext/ui/components/dialog"
import { PillGroupIndicator, pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { Tabs, TabsList, TabsTrigger } from "@newsnext/ui/components/tabs"
import { overlayScrollbarsRef, useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { useEffect, useRef } from "react"
import { useI18n } from "@/hooks/use-i18n"

export type { SettingsTabId } from "@/lib/settings"

interface SettingsModalShellProps {
  activeTab: SettingsTabId
  children?: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  onTabChange: (tabId: SettingsTabId) => void
}

const SETTINGS_TABS: Array<{ id: SettingsTabId, labelKey: StaticMessageKey }> = [
  { id: "general", labelKey: "general" },
  { id: "appearance", labelKey: "appearance" },
  { id: "sources", labelKey: "sources" },
  { id: "connections", labelKey: "integration" },
  { id: "data", labelKey: "data" },
]

export function SettingsModalShell({
  activeTab,
  children,
  open,
  onOpenChange,
  onTabChange,
}: SettingsModalShellProps): React.JSX.Element {
  const { t } = useI18n()
  const tabs = SETTINGS_TABS.map(tab => ({ id: tab.id, label: t(tab.labelKey) }))
  const contentRef = useRef<HTMLDivElement>(null)
  const contentScrollRef = useOverlayScrollbars(contentRef)
  const hasListScroll = activeTab === "sources"

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [activeTab])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ContentDialogContent surfaceClassName="min-h-0 py-0 pr-0">
        <DialogTitle className="sr-only">{t("preferences")}</DialogTitle>
        <Tabs
          orientation="vertical"
          value={activeTab}
          onValueChange={(value) => {
            const tab = tabs.find(item => item.id === value)
            if (tab) {
              onTabChange(tab.id)
            }
          }}
          className="min-h-0 w-full min-w-0"
        >
          <div ref={overlayScrollbarsRef} className="min-h-0 w-24 shrink-0 overflow-y-auto py-4.5 sm:w-32">
            <TabsList
              aria-label={t("preferences")}
              className="relative isolate mx-1 w-[calc(100%-0.5rem)] items-stretch gap-1 bg-transparent p-1"
            >
              <PillGroupIndicator orientation="vertical" />
              {tabs.map(tab => (
                <TabsTrigger
                  key={tab.id}
                  value={tab.id}
                  className={pillGroupItemClassName({ className: "z-10 h-9 rounded-full text-xs data-active:bg-transparent data-active:text-primary-foreground dark:data-active:border-transparent dark:data-active:bg-transparent dark:data-active:text-primary-foreground sm:text-sm" })}
                >
                  <span className="min-w-0 truncate" title={tab.label}>
                    {tab.label}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div
            ref={hasListScroll ? contentRef : contentScrollRef}
            className={cn(
              "min-h-0 min-w-0 flex-1 border-l border-border/60",
              hasListScroll
                ? "overflow-hidden"
                : "overflow-y-auto py-6.5 pr-6.5 pl-4 sm:py-8.5 sm:pr-8.5 sm:pl-6",
            )}
          >
            {children}
          </div>
        </Tabs>
      </ContentDialogContent>
    </Dialog>
  )
}
