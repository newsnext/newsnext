import { Radar } from "@/lib/mygo.gen"
import { mountRadarWindow } from "./main"
import "./style.css"

const revision = new URLSearchParams(location.search).get("request") ?? ""
const documentId = crypto.randomUUID()
const close = async () => Radar.close(revision)

async function start(): Promise<void> {
  try {
    const connection = await Radar.connect(revision, documentId)
    if (!await mountRadarWindow({ ...connection, openApp: href => Radar.openApp(revision, href), close })) return
  } catch (error) {
    const root = document.getElementById("root")!
    root.className = "flex items-center justify-center p-6 text-sm text-muted-foreground"
    root.textContent = error instanceof Error ? error.message : String(error)
  }
  document.getElementById("root")!.getBoundingClientRect()
  await document.fonts.ready
  document.getElementById("root")!.getBoundingClientRect()
  await Radar.rendered(revision, documentId)
}
window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing) return
  if (event.key === "Escape" || (event.key.toLowerCase() === "w" && (event.metaKey || event.ctrlKey))) {
    event.preventDefault()
    void close()
  }
})
void start().catch(console.error)
