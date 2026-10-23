import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext, Outlet, useNavigate, useParams } from "@tanstack/react-router"
import { useAtomValueRawSync } from "jotai"
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { Header } from "@/components/header"
import { ExternalRssRadarDialog } from "@/components/radar/external-rss-radar-dialog"
import { useDesktopReady } from "@/hooks/use-desktop-ready"
import { useI18n } from "@/hooks/use-i18n"
import { boardsAtom } from "@/store/board"
import { currentBoardIdAtom } from "@/store/settings"

const Devtools = import.meta.env.DEV
  ? lazy(() => import("@/components/devtools"))
  : () => null

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
}>()({
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
})

function NotFoundComponent() {
  useDesktopReady(true)
  const { t } = useI18n()
  return <div>{t("notFound")}</div>
}

function RootComponent() {
  // Sync subscription at the navigation boundary: avoids missing hydration between render and subscribe.
  const boards = useAtomValueRawSync(boardsAtom)
  const currentBoardId = useAtomValueRawSync(currentBoardIdAtom)
  const navigate = useNavigate()
  const { boardId: routeBoardId } = useParams({ strict: false })
  const previousBoardIdRef = useRef(currentBoardId)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null)
  const handleScrollContainerRef = useCallback((container: HTMLDivElement | null) => {
    scrollContainerRef.current = container
    setScrollContainer(container)
  }, [])

  useEffect(() => {
    const previousBoardId = previousBoardIdRef.current
    previousBoardIdRef.current = currentBoardId
    const targetBoard = boards.find(board => board.id === currentBoardId)
    if (
      previousBoardId === currentBoardId
      || routeBoardId === currentBoardId
      || !targetBoard
    ) {
      return
    }
    void navigate({
      to: "/board/$boardId",
      params: { boardId: currentBoardId },
    })
  }, [boards, currentBoardId, navigate, routeBoardId])

  return (
    <ScrollProgressProvider
      rootScrollContainer={scrollContainer}
      rootScrollContainerRef={scrollContainerRef}
    >
      <div
        ref={handleScrollContainerRef}
        className="relative h-full min-h-0 w-full overflow-y-auto scrollbar-hidden"
      >
        <div className="flex min-h-full w-full flex-col">
          <Header />
          <main className="relative flex min-h-0 grow shrink-0 flex-col">
            <Outlet />
          </main>
        </div>
      </div>
      <ExternalRssRadarDialog />
      <Suspense fallback={null}>
        <Devtools />
      </Suspense>
    </ScrollProgressProvider>
  )
}
