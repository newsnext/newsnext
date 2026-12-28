import type { FeedDescriptor, FeedNetworkRule } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { BoardItemTarget } from "@/lib/board/board-item"
import { PhCaretDown } from "@newsnext/ui/components/icons"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { CardBrowserSelect } from "./browser-select"

const transportLabels = {
  "direct": "networkDirect",
  "extension.fetch": "networkBackground",
  "extension.render": "networkRender",
} as const

interface PermissionRow {
  origin: string
  route?: FeedNetworkRule
}

function originOf({ scheme = "https", host }: FeedNetworkRule) {
  return `${scheme}://${host}`
}

function routeRows(routes: readonly FeedNetworkRule[]): PermissionRow[] {
  return routes.map(route => ({ origin: originOf(route), route }))
}

function originRows(origins: string[]): PermissionRow[] {
  return [...new Set(origins)].map(origin => ({ origin }))
}

type CardPermissionsProps = {
  feed: FeedDescriptor
  target?: BoardItemTarget<"card">
  initiallyOpen?: boolean
} | {
  feed?: never
  target: BoardItemTarget<"widget">
  initiallyOpen?: never
}

export function CardPermissions(props: CardPermissionsProps): JSX.Element {
  const i18n = useI18n()
  const groups = createMemo(() => {
    const { network = [], imageProxy = [], secrets = [] } = props.feed ?? {}
    const routes = [...network, ...imageProxy]
    const usesBrowser = props.target?.kind === "widget" || secrets.length > 0 || routes.some(rule => rule.transport === "extension.fetch" || rule.transport === "extension.render")
    return [
      { label: i18n.t("networkTargets"), rows: routeRows(network), browserTarget: usesBrowser ? props.target : undefined },
      { label: i18n.t("imageProxy"), rows: routeRows(imageProxy) },
      {
        label: i18n.t("cookies"),
        rows: originRows([
          ...secrets.filter(secret => secret.type === "cookie").map(secret => secret.origin),
          ...routes.filter(route => route.transport === "extension.render" || route.credentials === "include").map(originOf),
        ]),
      },
      { label: i18n.t("localStorageAccess"), rows: originRows(secrets.filter(secret => secret.type === "localStorage").map(secret => secret.origin)) },
    ].filter(group => group.rows.length || group.browserTarget)
  })
  return (
    <>
      {!groups().length
        ? (
            <div class="flex min-h-11 items-center justify-between gap-2">
              <span class="font-semibold">{i18n.t("permissions")}</span>
              <span class="text-right text-xs text-muted-foreground">{i18n.t("noAdditionalPermissions")}</span>
            </div>
          )
        : (
            <details class="card-details group/details" open={props.initiallyOpen}>
              <summary class="flex min-h-11 cursor-pointer list-none items-center gap-2 curve-row focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
                <span class="shrink-0 font-semibold">{i18n.t("permissions")}</span>
                <span class="ml-auto truncate text-xs text-muted-foreground motion-safe:transition-opacity motion-safe:duration-150 group-open/details:opacity-0">{groups().map(group => group.label).join(" · ")}</span>
                <PhCaretDown class="size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 group-open/details:rotate-180" />
              </summary>
              <dl class="space-y-2 pb-2">
                {groups().map(group => (
                  <div class="space-y-1">
                    <dt class="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                      {group.label}
                      {group.browserTarget && <CardBrowserSelect target={group.browserTarget} />}
                    </dt>
                    <dd hidden={!group.rows.length}>
                      <ul class="divide-y divide-foreground/5 curve-row clip-squircle bg-foreground/5 px-2">
                        {group.rows.map(({ origin, route }) => (
                          <li class="flex items-start justify-between gap-3 py-1 text-[0.8125rem] leading-5">
                            <span class="min-w-0 select-text wrap-anywhere">
                              <span class="text-muted-foreground">{origin.match(/^https?:\/\//)?.[0]}</span>
                              <span class="font-medium">{origin.replace(/^https?:\/\//, "")}</span>
                              {route?.path && (
                                <span class="text-muted-foreground">
                                  <wbr />
                                  {route.path}
                                </span>
                              )}
                              {route?.pathPrefix && (
                                <span class="block text-xs text-muted-foreground">
                                  {i18n.t("networkPathPrefix")}
                                  {" "}
                                  {route.pathPrefix}
                                </span>
                              )}
                            </span>
                            {route && <span class="max-w-[40%] shrink-0 text-right text-xs leading-5 text-muted-foreground">{i18n.t(route.context ? "networkTab" : transportLabels[route.transport ?? "direct"])}</span>}
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
    </>
  )
}
