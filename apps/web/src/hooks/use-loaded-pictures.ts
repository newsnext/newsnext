import type { Accessor } from "solid-js"
import { createMemo, createSignal, untrack } from "solid-js"
/** Track only successfully displayed images from the current set of sources. */
export function useLoadedPictures(sources: Accessor<readonly (string | undefined)[]>) {
  const key = createMemo(() => JSON.stringify(sources()))
  const [state, setState] = createSignal<{
    key: string
    loaded: string[]
  }>(previous => ({ key: key(), loaded: (previous?.loaded ?? []).filter(source => untrack(sources).includes(source)) }))
  const pictures = createMemo(() => state().loaded)
  const onImageStatusChange = (source: string, loaded: boolean) => {
    setState((previous) => {
      if (previous.key !== key() || previous.loaded.includes(source) === loaded)
        return previous
      return {
        key: key(),
        loaded: loaded ? [...previous.loaded, source] : previous.loaded.filter(value => value !== source),
      }
    })
  }
  return {
    get pictures() {
      return pictures()
    },
    onImageStatusChange,
  }
}
