import { createReader } from "./reader"

declare global {
  interface Window {
    __newsnextReader?: ReturnType<typeof createReader>
  }
}

window.__newsnextReader ??= createReader()
