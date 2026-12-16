/** @jest-environment happy-dom */
import { toAppDeepLink } from "@newsnext/application/app-link"
import { QueryClient } from "@tanstack/solid-query"
import { createMemoryHistory, createRouter } from "@tanstack/solid-router"
import { expect, it, vi } from "bun:test"
import { routeTree } from "./routes"

vi.mock("@/pages/__root", async () => {
  const { createRootRouteWithContext } = await import("@tanstack/solid-router")
  const { validateAppRouteSearch } = await import("@/lib/app-route-search")
  return { Route: createRootRouteWithContext()({ validateSearch: validateAppRouteSearch, component: () => null }) }
})
vi.mock("@/pages/index", () => ({ IndexComponent: () => null }))
vi.mock("@/pages/board/$boardId", () => ({ BoardIdComponent: () => null }))

function createTestRouter(href: string) {
  return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }), context: { queryClient: new QueryClient() }, isServer: false })
}

it("uses the same Router for Board IDs, layers, query parameters and fragments", async () => {
  const router = createTestRouter("/")
  const location = router.buildLocation({ to: "/board/$boardId", params: { boardId: "board id" }, search: { layer: "next" }, hash: "card" })
  expect(toAppDeepLink(location.href, "newsnext")).toBe("newsnext:///board/board%20id?layer=next#card")
  await router.navigate({ href: location.href })
  expect(router.state.location.pathname).toBe("/board/board id")
  expect(router.state.matches.at(-1)).toMatchObject({ params: { boardId: "board id" }, search: { layer: "next" } })
  expect(router.state.location.hash).toBe("card")
  await router.navigate({ href: "/board/other?layer=now" })
  expect(router.state.matches.at(-1)).toMatchObject({ params: { boardId: "other" }, search: { layer: "now" } })
})

it.each([
  ["/?layer=next", { layer: "next" as const }],
  ["/board/main?layer=now", { layer: "now" as const }],
])("validates %s through the shared Router search", async (href, search) => {
  const router = createTestRouter(href as string)
  await router.load()
  expect(router.state.matches.at(-1)?.search).toEqual(search)
})

it("keeps invalid destinations and search values in the Router's existing handling", async () => {
  const router = createTestRouter("/board/main?layer=invalid")
  await router.load()
  expect(router.state.matches.at(-1)?.search).toEqual({ layer: undefined })
  await router.navigate({ href: "/unknown" })
  expect(router.state.matches.some(match => match.status === "notFound" || match._notFound)).toBe(true)
})
