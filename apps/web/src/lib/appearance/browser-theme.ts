let context: CanvasRenderingContext2D | null | undefined

export function syncBrowserTheme(): void {
  const meta = document.querySelector<HTMLMetaElement>("meta[name='theme-color']")
  if (!meta)
    return
  const themeColor = getComputedStyle(document.documentElement).getPropertyValue("--browser-theme-color").trim()
  if (!themeColor)
    return
  if (context === undefined) {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    context = canvas.getContext("2d", { willReadFrequently: true })
  }
  if (!context)
    return
  // Browser chrome color parsers may treat modern CSS color channels as 8-bit RGB.
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = themeColor
  context.fillRect(0, 0, 1, 1)
  const channels = context.getImageData(0, 0, 1, 1).data.subarray(0, 3)
  const color = `#${Array.from(channels, channel => channel.toString(16).padStart(2, "0")).join("")}`
  if (meta.content !== color)
    meta.content = color
}
