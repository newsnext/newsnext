import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { FramePage } from "./frames"
import { Playground } from "./page"
import "./style.css"

const state = new URLSearchParams(location.search).get("state")
if (state)
  document.documentElement.dataset.previewFrame = ""
renderPersistentSolidRoot(document.getElementById("root")!, () => state ? <FramePage state={state} /> : <Playground />)
