import type { FeedDescriptor, FeedImageProxyOptions, FeedNetworkRule } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"

function describeRoute({ host, scheme = "https", path, pathPrefix, transport = "direct" }: FeedNetworkRule | FeedImageProxyOptions): string {
  return `${scheme}://${host}${path ?? pathPrefix ?? ""} (${transport})`
}

export function FeedNetworkDetails(props: {
  feed: FeedDescriptor
}): JSX.Element {
  const i18n = useI18n()
  const groups = createMemo(() => [
    {
      label: i18n.t("networkTargets"),
      hosts: props.feed.network.map(describeRoute),
    },
    {
      label: i18n.t("imageProxy"),
      hosts: (props.feed.imageProxy ?? []).map(describeRoute),
    },
    {
      label: i18n.t("cookies"),
      hosts: [...new Set([
        ...(props.feed.secrets ?? []).filter(secret => secret.type === "cookie").map(secret => secret.origin),
        ...[...props.feed.network, ...props.feed.imageProxy ?? []].flatMap(({ host, scheme = "https", credentials }) => credentials === "include" ? [`${scheme}://${host}`] : []),
      ])],
    },
  ].filter(group => group.hosts.length > 0))
  return (
    <>
      {!groups().length
        ? <p class="text-muted-foreground">{i18n.t("noAdditionalPermissions")}</p>
        : (
            <dl class="min-w-0 space-y-1 text-left">
              {groups().map(group => (
                <div class="flex items-start justify-between gap-4">
                  <dt class="shrink-0 font-medium text-muted-foreground">{group.label}</dt>
                  <dd class="min-w-0 text-right">
                    <ul class="space-y-0.5 break-all font-mono">
                      {group.hosts.map(host => <li>{host}</li>)}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
          )}
    </>
  )
}
