let host: { openApp: (href: string) => Promise<void>, close: () => Promise<void> } | undefined

export function configureRadarWindow(value: NonNullable<typeof host>): void {
  host = value
}

export function isRadarWindow(): boolean {
  return host !== undefined
}

export async function openAppFromRadar(href: string): Promise<void> {
  if (!host) throw new Error("Radar window is unavailable")
  await host.openApp(href)
}

export async function closeRadarWindow(): Promise<void> {
  await host?.close()
}

export async function openRadarHome(): Promise<void> {
  await openAppFromRadar("/")
  await closeRadarWindow()
}
