import type { JSX } from "@solidjs/web"

const RAIL_PATH = "M6 0 Q0 25 6 50 Q12 75 6 100"
const LABEL_RAIL_PATH = "M16 0 Q3 0 2 20 Q2 35 6 50 Q12 75 6 100"
const RAIL_COLOR = "var(--timeline-rail-color)"
const RAIL_MASK = "linear-gradient(to bottom, rgb(0 0 0 / 5%), rgb(0 0 0 / 35%) 55%, rgb(0 0 0 / 5%))"
interface TimelineRailProps {
  showLabel: boolean
}
export function TimelineRail(props: TimelineRailProps): JSX.Element {
  return (
    <div class="-translate-x-1/8 pointer-events-none absolute inset-y-0 w-4" aria-hidden="true">
      {/* Keep the fade local to each row without SVG fragment references during recycling. */}
      <svg class="pointer-events-none absolute inset-0 h-full w-full [--timeline-rail-color:var(--color-theme-500)] dark:[--timeline-rail-color:var(--color-theme-300)]" style={{ "mask-image": RAIL_MASK, "-webkit-mask-image": RAIL_MASK }} viewBox="0 0 14 100" preserveAspectRatio="none">
        <path d={props.showLabel ? LABEL_RAIL_PATH : RAIL_PATH} class="fill-none" stroke={RAIL_COLOR} vector-effect="non-scaling-stroke" stroke-width={1.25} stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </div>
  )
}
