import type { SourceLoadResponse } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/react-query"
import type { PropsWithChildren } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { domMax, LazyMotion, MotionConfig } from "motion/react"
import { useEffect } from "react"
import { I18nProvider } from "@/components/i18n-provider"
import { useBackgroundEvent } from "@/hooks/use-background-event"
import { daemonEvents } from "@/lib/daemon"

interface AppProviderProps {
  queryClient: QueryClient
}
export function AppProvider({ children, queryClient }: PropsWithChildren<AppProviderProps>) {
  useBackgroundEvent("source.catalogChanged", () => {
    void queryClient.invalidateQueries({
      predicate: query => ["source-catalog", "source-descriptor", "source", "card", "radar"].includes(String(query.queryKey[0])),
    })
  })
  useEffect(() => {
    const updated = (event: Event): void => {
      const { cardId, response } = (event as CustomEvent<{
        cardId: string
        response: SourceLoadResponse
      }>).detail
      queryClient.setQueryData(["card", cardId], response)
    }
    const reconnected = (): void => {
      void queryClient.invalidateQueries()
    }
    daemonEvents.addEventListener("liveCard.changed", updated)
    daemonEvents.addEventListener("reconnected", reconnected)
    return () => {
      daemonEvents.removeEventListener("liveCard.changed", updated)
      daemonEvents.removeEventListener("reconnected", reconnected)
    }
  }, [queryClient])
  useEffect(() => {
    const preventContextMenuOutsideNewsItems = (event: MouseEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest("[data-news-item]")) {
        return
      }
      event.preventDefault()
    }
    document.addEventListener("contextmenu", preventContextMenuOutsideNewsItems)
    return () => document.removeEventListener("contextmenu", preventContextMenuOutsideNewsItems)
  }, [])
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domMax}>
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        </I18nProvider>
      </LazyMotion>
    </MotionConfig>
  )
}
