import type { RssSubscription } from "./subscription"

export type RadarWindowContext = {
  browserId: string
  tabId: number
  url: string
  title?: string
} | { subscription: RssSubscription }

export interface RadarWindowConnection {
  backend: string
  token: string
}
