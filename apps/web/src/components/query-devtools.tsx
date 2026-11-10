import { TanstackQueryDevtools } from "@tanstack/query-devtools"
import { onlineManager, useQueryClient } from "@tanstack/solid-query"
import { onSettled } from "solid-js"

export default function QueryDevtools() {
  const devtools = new TanstackQueryDevtools({
    client: useQueryClient(),
    onlineManager,
    queryFlavor: "Solid Query",
    version: "5",
    buttonPosition: "bottom-right",
    initialIsOpen: false,
  })
  let container!: HTMLDivElement
  onSettled(() => {
    devtools.mount(container)
    return () => devtools.unmount()
  })
  return <div ref={container} />
}
