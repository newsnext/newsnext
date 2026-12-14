import { buttonClassName } from "@newsnext/ui/components/button"
import { PhGithubLogo } from "@newsnext/ui/components/icons"

export function GitHubLink() {
  return (
    <a
      class={buttonClassName({ variant: "ghost", size: "icon", class: "island-pill size-10 max-[22.5rem]:hidden" })}
      href="https://github.com/newsnext/newsnext"
      target="_blank"
      rel="noreferrer"
      title="GitHub"
      aria-label="GitHub"
    >
      <PhGithubLogo class="size-5" aria-hidden="true" />
    </a>
  )
}
