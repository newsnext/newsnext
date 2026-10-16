import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"

export function PermissionsSettings(_props: {
  onOpenLiveCard: (id: string, boardId: string) => Promise<void>
}) {
  const { t } = useI18n()
  return <ConfigSection title={t("permissions")} surfaceClassName="p-4"><p className="text-sm leading-6 text-muted-foreground">{t("browserHostPermissionsDescription")}</p></ConfigSection>
}
