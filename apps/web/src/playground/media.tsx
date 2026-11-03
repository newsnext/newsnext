import { COLORS } from "@newsnext/shared/constants"
import { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage } from "@newsnext/ui/components/avatar"
import { Button } from "@newsnext/ui/components/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@newsnext/ui/components/card"
import { GeneratedAvatar } from "@newsnext/ui/components/generated-avatar"
import { LucideExternalLink, PhCheckIcon, PhGithubLogo, PhMagnifyingGlassIcon } from "@newsnext/ui/components/icons"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { ThemeIcon } from "@newsnext/ui/components/theme-icon"
import { WordmarkLogo } from "@newsnext/ui/components/wordmark-logo"
import { createSignal, For } from "solid-js"
import { CardAvatar } from "@/components/card-shell/card-avatar"
import samplePicture from "./reading-chart.svg?url&no-inline"
import { Section, State, StateGrid } from "./section"

export { samplePicture }
const invalidPicture = "data:image/png;base64,invalid"

export function Avatars() {
  return (
    <div class="space-y-5">
      <Section title="Sizes, image and fallback" surface>
        <div class="flex flex-wrap items-center gap-5">
          <For each={["xs", "sm", "default", "lg"] as const}>
            {size => (
              <Avatar size={size}>
                <AvatarImage src="/icon/icon.svg" alt="NewsNext" />
                <AvatarFallback>N</AvatarFallback>
                <AvatarBadge><PhCheckIcon /></AvatarBadge>
              </Avatar>
            )}
          </For>
          <Avatar size="lg">
            <AvatarImage src={invalidPicture} alt="Unavailable avatar" />
            <AvatarFallback>AB</AvatarFallback>
          </Avatar>
        </div>
        <AvatarGroup>
          <For each={["Morning", "Design", "Science"]}>{name => <Avatar><AvatarFallback><CardAvatar seed={name} title={name} /></AvatarFallback></Avatar>}</For>
          <AvatarGroupCount>+4</AvatarGroupCount>
        </AvatarGroup>
      </Section>
      <Section title="Generated identities" surface>
        <div class="flex flex-wrap items-center gap-5"><For each={COLORS}>{color => <Avatar class={color} size="lg"><AvatarFallback><CardAvatar seed="NewsNext" title={`${color} source`} /></AvatarFallback></Avatar>}</For></div>
        <div class="flex flex-wrap gap-4"><For each={["Morning", "Design", "Science"]}>{name => <GeneratedAvatar name={name} variant="beam" colors={["var(--color-theme-200)", "var(--color-theme-400)", "var(--color-theme-600)"]} size={48} aria-label={name} />}</For></div>
      </Section>
    </div>
  )
}

function FollowCard(props: { following: boolean }) {
  const [following, setFollowing] = createSignal(() => props.following)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Morning reading</CardTitle>
        <CardDescription>A collection of sources for your day.</CardDescription>
        <CardAction><Button variant="ghost" size="sm" onClick={() => setFollowing(value => !value)}>{following() ? "Following" : "Follow"}</Button></CardAction>
      </CardHeader>
      <CardContent><p class="text-sm text-muted-foreground">A standard surface with a header, action, content and footer.</p></CardContent>
      <CardFooter><Button variant="secondary" size="sm">View collection</Button></CardFooter>
    </Card>
  )
}
export function Surfaces() {
  return (
    <StateGrid>
      <State title="Default · unfollowed"><FollowCard following={false} /></State>
      <State title="Default · followed"><FollowCard following /></State>
      <State title="Subtle">
        <Card variant="subtle">
          <CardContent>
            <h3 class="font-medium">Subtle surface</h3>
            <p class="mt-2 text-muted-foreground">Grouped settings and secondary information.</p>
          </CardContent>
        </Card>
      </State>
      <State title="Compact">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Compact surface</CardTitle>
            <CardDescription>Smaller insets with the same hierarchy.</CardDescription>
          </CardHeader>
          <CardContent><Button size="sm" variant="secondary">Open</Button></CardContent>
        </Card>
      </State>
    </StateGrid>
  )
}

export function Images() {
  const [failed, setFailed] = createSignal(false)
  return (
    <div class="space-y-6">
      <Section title="Reserved image geometry">
        <StateGrid>
          <State title="Loading"><div aria-busy="true" aria-label="Image loading" class="grid aspect-video animate-pulse place-items-center rounded-xl bg-muted"><span class="text-xs text-muted-foreground">Loading image…</span></div></State>
          <State title="Loaded"><div class="aspect-video overflow-hidden rounded-xl bg-muted"><ProxiedImage src={samplePicture} alt="Reading chart" loading="eager" class="size-full object-cover" /></div></State>
          <State title="Failed">
            <div class="grid aspect-video place-items-center overflow-hidden rounded-xl bg-muted">
              <ProxiedImage src={invalidPicture} alt="Unavailable cover" loading="eager" class="col-start-1 row-start-1 size-full object-cover" onError={() => setFailed(true)} />
              {failed() && <span class="col-start-1 row-start-1 text-xs text-muted-foreground">Image unavailable</span>}
            </div>
          </State>
        </StateGrid>
      </Section>
      <Section title="Contain and cover">
        <div class="flex flex-wrap gap-6">
          <State title="Contain"><ProxiedImage src="/icon/icon.svg" alt="Contained icon" loading="eager" class="size-32 rounded-xl bg-muted object-contain p-4" /></State>
          <State title="Cover"><ProxiedImage src={samplePicture} alt="Cropped cover" loading="eager" class="size-32 rounded-xl bg-muted object-cover" /></State>
        </div>
      </Section>
    </div>
  )
}

export function Branding() {
  return (
    <div class="space-y-5">
      <Section title="Theme icons" surface><div class="flex flex-wrap gap-4"><For each={COLORS}>{color => <ThemeIcon color={color} class="size-12" aria-label={`${color} app icon`} />}</For></div></Section>
      <Section title="Wordmark" surface><WordmarkLogo class="h-auto w-64 max-w-full" /></Section>
      <Section title="Interface icons" surface>
        <div class="flex items-center gap-6 text-2xl">
          <PhMagnifyingGlassIcon />
          <PhCheckIcon />
          <LucideExternalLink />
          <PhGithubLogo />
        </div>
      </Section>
    </div>
  )
}
