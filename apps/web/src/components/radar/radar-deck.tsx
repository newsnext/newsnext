import type { RadarDeckCardProps, RadarDeckViewProps } from "./radar-deck-view"
import { createMemo } from "solid-js"
import { liveCardFolder } from "@/components/board-folder"
import { LiveCard } from "@/components/live-card"
import { actions } from "@/lib/actions"
import { boards } from "@/store/board"
import { recentBoardId } from "@/store/settings"
import { RadarDeckView } from "./radar-deck-view"

function RadarLiveCard(props: RadarDeckCardProps) {
  return <LiveCard feed={props.feed} target={{ kind: "draft", onPatchChange: props.onPatchChange }} class={props.class} />
}

export function RadarDeck(props: Pick<RadarDeckViewProps, "suggestions" | "onCreated">) {
  const destinations = createMemo(() => boards().map(liveCardFolder))
  return <RadarDeckView suggestions={props.suggestions} onCreated={props.onCreated} boards={destinations()} initialBoardId={recentBoardId()} onCreate={actions.liveCard.create} Card={RadarLiveCard} />
}
