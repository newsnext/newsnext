import type { RadarRequest } from "@/lib/radar/launch"
import type { QueryClient } from "@tanstack/solid-query"
import { createRootRouteWithContext, Outlet, useNavigate, useParams } from "@tanstack/solid-router"
import { createEffect, createSignal, lazy, Loading, untrack } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { Header } from "@/components/header"
import { useI18n } from "@/hooks/use-i18n"
import { validateAppRouteSearch } from "@/lib/app-route-search"
import { boards as storeBoards } from "@/store/board"
import { currentBoardId as storeCurrentBoardId } from "@/store/settings"

const RadarDialog = lazy(() => import("@/components/radar/radar-dialog"), { export: "RadarDialog" })

const QueryDevtools = import.meta.env.VITE_NEWSNEXT_DEVTOOLS === "1" ? lazy(() => import("@/components/query-devtools")) : () => null

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
  radar?: RadarRequest
}>()({
  component: RootComponent,
  validateSearch: validateAppRouteSearch,
  notFoundComponent: NotFoundComponent,
})
function NotFoundComponent() {
  const i18n = useI18n()
  return <div>{i18n.t("notFound")}</div>
}
function RootComponent() {
  // Sync subscription at the navigation boundary: avoids missing hydration between render and subscribe.
  const boards = storeBoards
  const currentBoardId = storeCurrentBoardId
  const navigate = useNavigate()
  const context = Route.useRouteContext()
  const routeParams = useParams({ strict: false })
  const previousBoardIdRef = { current: untrack(currentBoardId) }
  const scrollContainerRef = { current: null as HTMLDivElement | null }
  const [scrollContainer, setScrollContainer] = createSignal<HTMLDivElement | null>(null)
  const handleScrollContainerRef = (container: HTMLDivElement | null) => {
    scrollContainerRef.current = container
    setScrollContainer(container)
  }
  createEffect(() => {
    const selectedId = currentBoardId()
    const available = boards()
    const routeId = routeParams().boardId
    return [available.some(board => board.id === selectedId), selectedId, navigate, routeId, available.some(board => board.id === routeId), available[0]?.id] as const
  }, ([targetExists, currentCurrentBoardId, currentNavigate, currentBoardId, routeExists, firstBoardId]) => {
    const previousBoardId = previousBoardIdRef.current
    previousBoardIdRef.current = currentCurrentBoardId
    // Imports and resets from another window can remove the Board in this route.
    if (currentBoardId && !routeExists && firstBoardId) {
      void untrack(() => currentNavigate({
        to: "/board/$boardId",
        params: { boardId: targetExists ? currentCurrentBoardId : firstBoardId },
        replace: true,
      }))
      return
    }
    if (previousBoardId === currentCurrentBoardId
      || currentBoardId === currentCurrentBoardId
      || !targetExists) {
      return
    }
    void untrack(() => currentNavigate({
      to: "/board/$boardId",
      params: { boardId: currentCurrentBoardId },
    }))
  })
  return (
    <ScrollProgressProvider rootScrollContainer={scrollContainer()} rootScrollContainerRef={scrollContainerRef}>
      <div ref={handleScrollContainerRef} class="relative h-full min-h-0 w-full overflow-y-auto overscroll-y-contain scrollbar-hidden">
        <div class="flex min-h-full w-full flex-col">
          <Header />
          <main class="relative flex min-h-0 grow shrink-0 flex-col">
            <Outlet />
          </main>
        </div>
      </div>
      {context().radar && <Loading fallback={null}><RadarDialog request={context().radar} /></Loading>}
      {import.meta.env.VITE_NEWSNEXT_DEVTOOLS === "1" && <Loading fallback={null}><QueryDevtools /></Loading>}
    </ScrollProgressProvider>
  )
}
