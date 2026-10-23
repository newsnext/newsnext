import { useCallback, useState } from "react"

/** Track only successfully displayed images from the current set of sources. */
export function useLoadedPictures(sources: readonly (string | undefined)[]) {
  const key = JSON.stringify(sources)
  const [state, setState] = useState({ key, loaded: [] as string[] })
  const pictures = state.key === key ? state.loaded : state.loaded.filter(source => sources.includes(source))
  if (state.key !== key) setState({ key, loaded: pictures })
  const onImageStatusChange = useCallback((source: string, loaded: boolean) => {
    setState((previous) => {
      if (previous.key !== key || previous.loaded.includes(source) === loaded) return previous
      return { key, loaded: loaded ? [...previous.loaded, source] : previous.loaded.filter(value => value !== source) }
    })
  }, [key])
  return { pictures, onImageStatusChange }
}
