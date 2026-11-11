import type { JSX } from "@solidjs/web"

export const TITLE_ISLAND_FEATURE_PRIORITY = {
  notification: 200,
  interaction: 300,
} as const
export interface TitleIslandFeature {
  blockOutsideInteraction?: boolean
  content: JSX.Element
  height: number
  onDismiss?: () => void
  priority: number
  width: number
}
export function resolveTitleIslandFeature(features: readonly (TitleIslandFeature | null | undefined)[]): TitleIslandFeature | null {
  let activeFeature: TitleIslandFeature | null = null
  for (const feature of features) {
    if (feature && (!activeFeature || feature.priority > activeFeature.priority)) {
      activeFeature = feature
    }
  }
  return activeFeature
}
