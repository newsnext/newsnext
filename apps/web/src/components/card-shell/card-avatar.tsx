import type { JSX } from "@solidjs/web"
import { GeneratedAvatar as Avatar } from "@newsnext/ui/components/generated-avatar"

const colors = [
  "var(--color-theme-200)",
  "var(--color-theme-300)",
  "var(--color-theme-500)",
  "var(--color-theme-700)",
  "var(--color-theme-900)",
]
interface CardAvatarProps {
  seed: string
  title: string
  variant?: "bauhaus" | "beam"
}
export function CardAvatar(props: CardAvatarProps): JSX.Element {
  return (<Avatar name={props.seed} variant={props.variant ?? "bauhaus"} colors={colors} size="100%" aria-label={props.title} focusable="false" class="size-full overflow-hidden rounded-full" />)
}
