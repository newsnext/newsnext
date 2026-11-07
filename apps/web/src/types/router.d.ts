import type { Router } from "@tanstack/solid-router"
import type { routeTree } from "@/entrypoints/app/routes"

declare module "@tanstack/solid-router" {
  interface Register {
    router: Router<typeof routeTree>
  }
}
