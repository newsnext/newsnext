import { ItemReadState } from "@/lib/read-items"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { ItemReadStateContext } from "@/store/read-items"
import { FramePage } from "./frames"
import { Playground } from "./page"
import "./style.css"

const state = new URLSearchParams(location.search).get("state")
const readItems = new ItemReadState({
  read: async () => [],
  mark: async () => {},
  reportError: console.error,
})
if (state)
  document.documentElement.dataset.previewFrame = ""
renderPersistentSolidRoot(document.getElementById("root")!, () => (
  <ItemReadStateContext value={readItems}>
    {state ? <FramePage state={state} /> : <Playground />}
  </ItemReadStateContext>
))
