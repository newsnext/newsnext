import type { FeedCapabilities } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"

export function FeedCapabilitiesDetails(props: {
  capabilities: FeedCapabilities
}): JSX.Element {
  const i18n = useI18n()
  const groups = createMemo(() => [
    { label: i18n.t("networkTargets"), hosts: props.capabilities.network },
    { label: i18n.t("cookies"), hosts: props.capabilities.cookies },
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
