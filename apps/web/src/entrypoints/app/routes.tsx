import { createRoute, lazyRouteComponent } from "@tanstack/solid-router"
import { validateAppRouteSearch } from "@/lib/app-route-search"
import { isHosted } from "@/lib/runtime"
import { Route as rootRoute } from "@/pages/__root"
import { BoardLayout } from "@/pages/board-layout"
import { BoardIdComponent } from "@/pages/board/$boardId"
import { IndexComponent } from "@/pages/index"

const boardLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "_boards",
  component: BoardLayout,
  validateSearch: validateAppRouteSearch,
})
const indexRoute = createRoute({
  getParentRoute: () => boardLayout,
  path: "/",
  component: IndexComponent,
})
// Board renders immediately from Workspace + snapshots; Feed descriptors
// resolve on demand per LiveCard so a large registry never blocks rendering.
const boardRoute = createRoute({
  getParentRoute: () => boardLayout,
  path: "/board/$boardId",
  component: BoardIdComponent,
})
const previewRoutes = isHosted
  ? []
  : [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/widget-preview/$widgetId",
        component: lazyRouteComponent(() => import("@/pages/widget-preview"), "WidgetPreview"),
      }),
    ]
export const routeTree = rootRoute.addChildren([
  boardLayout.addChildren([indexRoute, boardRoute]),
  ...previewRoutes,
])
