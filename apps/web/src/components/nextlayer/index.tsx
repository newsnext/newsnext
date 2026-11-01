import { useI18n } from "@/hooks/use-i18n"
import { LiveWidgetGrid } from "./live-widget-grid"

interface NextLayerProps {
  boardId: string
  onReady?: () => void
  viewReady: boolean
}
export function NextLayer(props: NextLayerProps) {
  const i18n = useI18n()
  return (
    <>
      <h1 class="sr-only">{i18n.t("nextLayerTitle")}</h1>
      <LiveWidgetGrid boardId={props.boardId} onReady={props.onReady} viewReady={props.viewReady} />
    </>
  )
}
