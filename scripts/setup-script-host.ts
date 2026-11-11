import { vi } from "vitest"
import { callNative } from "./test-feed-host"

// Tests exercise the production Go processor without a running daemon.
vi.stubGlobal("__newsnextProcessing", {
  stripHtml: (html: string) => callNative("stripHtml", html),
})
