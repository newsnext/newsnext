import { Outlet } from "@tanstack/solid-router"
import { createSignal, lazy, Loading } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { Header } from "@/components/header"

const QueryDevtools = import.meta.env.VITE_NEWSNEXT_DEVTOOLS === "1" ? lazy(() => import("@/components/query-devtools")) : () => null

export function BoardLayout() {
  const scrollContainerRef = { current: null as HTMLDivElement | null }
  const [scrollContainer, setScrollContainer] = createSignal<HTMLDivElement | null>(null)
  const handleScrollContainerRef = (container: HTMLDivElement | null) => {
    scrollContainerRef.current = container
    setScrollContainer(container)
  }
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
      {import.meta.env.VITE_NEWSNEXT_DEVTOOLS === "1" && <Loading fallback={null}><QueryDevtools /></Loading>}
    </ScrollProgressProvider>
  )
}
