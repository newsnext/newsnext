import type { SourceCapabilities } from "@newsnext/sdk/models"
import { useI18n } from "@/hooks/use-i18n"

export function SourceCapabilitiesDetails({ capabilities }: { capabilities: SourceCapabilities }): React.JSX.Element {
  const { t } = useI18n()
  const groups = [
    { label: t("networkTargets"), hosts: capabilities.network },
    { label: t("cookies"), hosts: capabilities.cookies },
  ].filter(group => group.hosts.length > 0)

  if (!groups.length) return <p className="text-muted-foreground">{t("noAdditionalPermissions")}</p>
  return (
    <dl className="min-w-0 space-y-1 text-left">
      {groups.map(({ label, hosts }) => (
        <div key={label} className="flex items-start justify-between gap-4">
          <dt className="shrink-0 font-medium text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right">
            <ul className="space-y-0.5 break-all font-mono">
              {hosts.map(host => <li key={host}>{host}</li>)}
            </ul>
          </dd>
        </div>
      ))}
    </dl>
  )
}
