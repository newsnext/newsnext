import { animateElement, prefersReducedMotion } from "@newsnext/ui/lib/animate"

type RadarPhase = "enter" | "dismiss" | "created"

export function animateRadarDeck(deck: HTMLElement, phase: RadarPhase, boardId?: string): Animation[] {
  if (!deck.animate || prefersReducedMotion()) return []
  const entering = phase === "enter"
  if (!entering) deck.setAttribute("data-radar-closing", phase)
  const animations: Animation[] = []
  const play = (element: HTMLElement, folded: Keyframe, duration: number, delay = 0) => {
    // Snapshot the current frame when Escape interrupts the entrance.
    const style = entering ? element.style : getComputedStyle(element)
    const current = { transform: style.transform || "none", opacity: style.opacity || 1 }
    animations.push(animateElement(element, entering ? [folded, current] : [current, folded], {
      duration,
      delay,
      easing: entering ? "cubic-bezier(.2,.85,.22,1)" : "cubic-bezier(.4,0,.8,.45)",
      fill: entering ? "backwards" : "both",
    }))
  }
  const stack = deck.querySelector<HTMLElement>("[data-radar-stack]")!
  const controls = deck.querySelector<HTMLElement>("[data-radar-controls]")
  const destinations = deck.querySelector<HTMLElement>("[data-radar-destinations]")
  const board = boardId && [...deck.querySelectorAll<HTMLElement>("[data-board-folder]")].find(element => element.dataset.boardFolder === boardId)
  const card = deck.querySelector<HTMLElement>("[data-radar-active]")
  if (phase === "created" && board && card) {
    const slot = board.querySelector<HTMLElement>("[data-folder-slot]")
    const target = (slot ?? board).getBoundingClientRect()
    const source = stack.getBoundingClientRect()
    const x = target.left + target.width / 2 - source.left - source.width / 2
    const y = target.top + target.height / 2 - source.top - source.height / 2
    const scale = slot && source.width ? target.width / source.width : 0.08
    const landed = `translate(${x}px, ${y}px) scale(${scale})`
    animations.push(animateElement(card, [
      { transform: getComputedStyle(card).transform, opacity: 1, easing: "cubic-bezier(.42,0,.22,1)" },
      { transform: landed, opacity: 1, offset: 0.64 },
      { transform: landed, opacity: 1, offset: 0.8 },
      { transform: landed, opacity: 0 },
    ], { duration: 510, fill: "both" }))
    animations.push(animateElement(board, [
      { opacity: 1, offset: 0.8 },
      { opacity: 0 },
    ], { duration: 510, fill: "both" }))
  } else {
    play(stack, { transform: "translateY(22px) scale(.94)", opacity: 0 }, entering ? 320 : 175)
    if (destinations) play(destinations, { transform: "translateY(8px)", opacity: 0 }, entering ? 220 : 120)
  }
  if (controls) play(controls, { transform: phase === "dismiss" ? "translateY(6px)" : "translateY(-8px)", opacity: 0 }, entering ? 210 : 105, entering ? 95 : 0)
  return animations
}
