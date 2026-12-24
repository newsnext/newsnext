import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "./card-header"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { createMemo, createSignal } from "solid-js"

interface CardFace {
  active: boolean
  dragHandleRef?: CardDragHandleRef
  flip: () => void
}

export function CardFrame(props: {
  color: string
  previewColor?: string
  dragHandleRef?: CardDragHandleRef
  front: (face: CardFace) => JSX.Element
  back: (face: CardFace) => JSX.Element
}) {
  const [side, setSide] = createSignal<"initial" | "back" | "front">("initial")
  const flipped = () => side() === "back"
  // Open details once, then keep edits and scroll position through subsequent flips.
  const opened = createMemo(() => side() !== "initial")
  const face = (back: boolean): CardFace => ({
    get active() {
      return flipped() === back
    },
    get dragHandleRef() {
      return flipped() === back ? props.dragHandleRef : undefined
    },
    flip: () => setSide(back ? "front" : "back"),
  })
  const front = face(false)
  const back = face(true)
  return (
    <FlipAnimate
      rotate="y"
      flipped={flipped()}
      class={flipped() ? props.previewColor ?? props.color : props.color}
      front={props.front(front)}
      back={opened() && props.back(back)}
    />
  )
}
