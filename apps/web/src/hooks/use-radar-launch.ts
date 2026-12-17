import { createSignal, onSettled } from "solid-js"

export type RadarRequest = { ticket: string } | { feedUrl: string }

export function useRadarLaunch() {
  const [radar, setRadar] = createSignal<RadarRequest>()
  onSettled(() => {
    const reset = () => setRadar(undefined)
    const receive = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string" || !/^[\w-]{43}$/.test(event.detail)) return
      event.preventDefault()
      setRadar({ ticket: event.detail })
    }
    const subscribe = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return
      const feed = URL.parse(event.detail)
      if (!feed || !["http:", "https:"].includes(feed.protocol) || feed.username || feed.password) return
      event.preventDefault()
      setRadar({ feedUrl: event.detail })
    }
    window.addEventListener("newsnext-radar", receive)
    window.addEventListener("newsnext-rss", subscribe)
    window.addEventListener("blur", reset)
    return () => {
      window.removeEventListener("newsnext-radar", receive)
      window.removeEventListener("newsnext-rss", subscribe)
      window.removeEventListener("blur", reset)
    }
  })
  const close = () => {
    setRadar(undefined)
    location.replace("?close")
  }
  return { radar, close }
}
