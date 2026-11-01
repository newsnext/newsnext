import type { Router } from "@tanstack/solid-router"
import type { routeTree } from "@/entrypoints/app/routeTree"

declare module "@tanstack/solid-router" {
  interface Register {
    router: Router<typeof routeTree>
  }
}
