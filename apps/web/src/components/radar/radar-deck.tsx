import type { RadarDeckCardProps, RadarDeckViewProps } from "./radar-deck-view"
import { createMemo } from "solid-js"
import { LiveCard } from "@/components/live-card"
import { boards, createLiveCard } from "@/store/board"
import { currentBoardId } from "@/store/settings"
import { RadarDeckView } from "./radar-deck-view"

function RadarLiveCard(props: RadarDeckCardProps) {
  return <LiveCard feed={props.feed} target={{ kind: "draft", onPatchChange: props.onPatchChange }} class={props.class} />
}

export function RadarDeck(props: Pick<RadarDeckViewProps, "suggestions" | "onCreated">) {
  const initialBoardId = createMemo(() => boards().find(board => board.id === currentBoardId())?.id ?? boards()[0]?.id)
  return <RadarDeckView suggestions={props.suggestions} onCreated={props.onCreated} boards={boards()} initialBoardId={initialBoardId()} onCreate={createLiveCard} Card={RadarLiveCard} />
}
