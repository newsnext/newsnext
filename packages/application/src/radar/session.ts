import type { RssSubscription } from "./subscription"

export type RadarSessionContext = {
  browserId: string
  tabId: number
  url: string
  title?: string
} | { subscription: RssSubscription }

export interface RadarConnection {
  backend: string
  token: string
}
