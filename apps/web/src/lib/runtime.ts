export const isHosted = import.meta.env.MODE === "hosted"
export const pwaEnabled = isHosted && import.meta.env.PROD
export const isDesktopWindow = typeof window !== "undefined" && "__NEWSNEXT_DESKTOP_HOST__" in window
export const isRadarPanel = typeof window !== "undefined" && "__NEWSNEXT_RADAR_PANEL__" in window
