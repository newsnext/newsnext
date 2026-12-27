import type { QueryClient } from "@tanstack/solid-query"
import { createRootRouteWithContext } from "@tanstack/solid-router"
import { useI18n } from "@/hooks/use-i18n"

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
}>()({
  notFoundComponent: NotFoundComponent,
})
function NotFoundComponent() {
  const i18n = useI18n()
  return <div>{i18n.t("notFound")}</div>
}
