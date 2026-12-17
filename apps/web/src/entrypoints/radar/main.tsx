import type { RadarRequest } from "@/hooks/use-radar-launch"
import { QueryClient } from "@tanstack/solid-query"
import { onCleanup, Show } from "solid-js"
import { PreviewProvider } from "@/components/preview-provider"
import { RadarDialog } from "@/components/radar/radar-dialog"
import { useRadarLaunch } from "@/hooks/use-radar-launch"
import { initializeMotionPreferences } from "@/lib/motion-preferences"
import { isRadarPanel } from "@/lib/runtime"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import "@/styles/index.css"

function PanelSession(props: { request: RadarRequest, close: () => void }) {
  const queryClient = new QueryClient()
  onCleanup(() => queryClient.clear())
  return (
    <PreviewProvider queryClient={queryClient}>
      <RadarDialog request={props.request} onClose={props.close} />
    </PreviewProvider>
  )
}

function RadarPanel() {
  const { radar, close } = useRadarLaunch()
  return <Show when={radar()} keyed>{value => <PanelSession request={value} close={close} />}</Show>
}

if (isRadarPanel) {
  initializeMotionPreferences()
  renderPersistentSolidRoot(document.getElementById("root")!, () => <RadarPanel />)
}
