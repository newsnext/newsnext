import type { JSX } from "@solidjs/web"
import { createMemo } from "solid-js"

const RAIL_PATH = "M6 0 Q0 25 6 50 Q12 75 6 100"
const LABEL_RAIL_PATH = "M16 0 Q3 0 2 20 Q2 35 6 50 Q12 75 6 100"
const RAIL_COLOR = "var(--timeline-rail-color)"
interface TimelineRailProps {
  gradientId: string
  index: number
  showLabel: boolean
}
export function TimelineRail(props: TimelineRailProps): JSX.Element {
  const id = createMemo(() => `${props.gradientId}-${props.index}`)
  return (
    <div class="-ml-0.5 pointer-events-none absolute inset-y-0 w-4" aria-hidden="true">
      <svg class="pointer-events-none absolute inset-0 h-full w-full [--timeline-rail-color:var(--color-theme-500)] dark:[--timeline-rail-color:var(--color-theme-300)]" viewBox="0 0 14 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id()} x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color={RAIL_COLOR} stop-opacity={0.05} />
            <stop offset="55%" stop-color={RAIL_COLOR} stop-opacity={0.35} />
            <stop offset="100%" stop-color={RAIL_COLOR} stop-opacity={0.05} />
          </linearGradient>
        </defs>
        <path d={props.showLabel ? LABEL_RAIL_PATH : RAIL_PATH} class="fill-none" stroke={`url(#${id()})`} vector-effect="non-scaling-stroke" stroke-width={1.25} stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </div>
  )
}
