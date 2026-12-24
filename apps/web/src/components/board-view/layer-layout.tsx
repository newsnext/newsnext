import type { JSX } from "@solidjs/web"
import type { ParentProps } from "solid-js"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { createSignal, onSettled } from "solid-js"

export interface BoardLayoutProps {
  boardId: string
  active: boolean
  entered: boolean
  onLayoutReady: () => void
}

export interface BoardViewport extends Pick<BoardLayoutProps, "onLayoutReady"> {
  readonly editable: boolean
  current: HTMLDivElement | null
  readonly horizontal: boolean
  readonly verticalScrollRef: { current: HTMLElement | null } | undefined
}

interface LayerViewportProps extends Pick<BoardViewport, "editable" | "onLayoutReady"> {
  pending: boolean
  message?: string
  class?: string
  children: (viewport: BoardViewport) => JSX.Element
}

// Scroll restoration subscribes once per visit, including visits that start empty.
export function LayerViewport(props: LayerViewportProps) {
  const scroll = useScrollProgressContext()
  const [horizontal, setHorizontal] = createSignal(false)
  onSettled(() => {
    const narrow = window.matchMedia("(width < 40rem)")
    const sync = () => setHorizontal(narrow.matches)
    sync()
    narrow.addEventListener("change", sync)
    return () => narrow.removeEventListener("change", sync)
  })
  const viewport: BoardViewport = {
    current: null,
    get horizontal() {
      return horizontal()
    },
    get editable() {
      return props.editable
    },
    get verticalScrollRef() {
      return props.editable ? scroll.rootScrollContainerRef : undefined
    },
    onLayoutReady: () => props.onLayoutReady(),
  }
  return (
    <div
      ref={(element) => {
        viewport.current = element
      }}
      class={cn("board-scroll-row scrollbar-hidden", props.class)}
    >
      {props.pending
        ? null
        : props.message
          ? <LayerMessage onLayoutReady={props.onLayoutReady}>{props.message}</LayerMessage>
          : props.children(viewport)}
    </div>
  )
}

function LayerMessage(props: ParentProps<Pick<BoardLayoutProps, "onLayoutReady">>) {
  onSettled(() => props.onLayoutReady())
  return <div class="flex min-h-[50vh] items-center justify-center px-6 text-center text-sm text-muted-foreground">{props.children}</div>
}
