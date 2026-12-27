import type { AppRouteSearch } from "@/lib/app-route-search"
import { Navigate, useSearch } from "@tanstack/solid-router"
import { createMemo, Show } from "solid-js"
import { applicationData } from "@/store/board"
import { recentBoardId, defaultBoardId } from "@/store/settings"

export function IndexComponent() {
  const search = useSearch({ from: "/_boards/" })
  return <BoardRedirect preferred={defaultBoardId()} search={search()} />
}

// Only consult device history on entry or when an import, reset or deletion removed the active Board.
export function BoardRedirect(props: { preferred?: string | null, search?: AppRouteSearch }) {
  const target = createMemo(() => {
    const ids = applicationData().boardOrder
    const preferred = props.preferred
    if (preferred && ids.includes(preferred)) return preferred
    const recent = recentBoardId()
    return ids.includes(recent) ? recent : ids[0]
  })
  return (
    <Show when={target()} keyed>
      {boardId => <Navigate to="/board/$boardId" params={{ boardId }} search={props.search} replace />}
    </Show>
  )
}
