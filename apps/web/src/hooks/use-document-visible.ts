import { createSignal, onSettled } from "solid-js"

export function useDocumentVisible() {
  const [visible, setVisible] = createSignal(document.visibilityState === "visible")
  onSettled(() => {
    const update = () => setVisible(document.visibilityState === "visible")
    document.addEventListener("visibilitychange", update)
    update()
    return () => document.removeEventListener("visibilitychange", update)
  })
  return visible
}
