import type { DesktopNavigationRequest } from "../mygo.gen.ts"
import { afterEach, expect, it, vi } from "bun:test"

const native = vi.hoisted(() => ({ read: vi.fn(), ack: vi.fn(), subscribe: vi.fn(), off: vi.fn() }))
vi.mock("./index", () => ({ isDesktop: () => true }))
vi.mock("../mygo.gen.ts", () => ({ Desktop: { getNavigation: native.read, acknowledgeNavigation: native.ack }, events: { desktopNavigationRequested: { on: native.subscribe } } }))
const { subscribeToDesktopRoutes, subscribeToDesktopRouteErrors } = await import("./route-requests")

afterEach(() => {
  subscribeToDesktopRouteErrors(() => {})()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it("subscribes before reading and ignores an older cold-start route", async () => {
  let receive!: (request: DesktopNavigationRequest) => void
  let resolve!: (request: DesktopNavigationRequest) => void
  native.subscribe.mockImplementation((listener) => {
    receive = listener
    return native.off
  })
  native.read.mockImplementation(() => new Promise<DesktopNavigationRequest>((done) => {
    resolve = done
  }))
  native.ack.mockResolvedValue(undefined)
  const navigate = vi.fn().mockResolvedValue(undefined)
  const connection = subscribeToDesktopRoutes(navigate)
  receive({ revision: 2, href: "/board/latest?layer=next" })
  resolve({ revision: 1, href: "/board/main?layer=now" })
  const off = await connection
  await vi.waitFor(() => expect(native.ack).toHaveBeenCalledExactlyOnceWith(2))
  expect(navigate).toHaveBeenCalledExactlyOnceWith("/board/latest?layer=next")
  off()
  receive({ revision: 3, href: "/board/closed" })
  expect(navigate).toHaveBeenCalledOnce()
  expect(native.off).toHaveBeenCalledOnce()
})

it("does not acknowledge an older navigation while a newer route is pending", async () => {
  let receive!: (request: DesktopNavigationRequest) => void
  native.subscribe.mockImplementation((listener) => {
    receive = listener
    return native.off
  })
  native.read.mockResolvedValue({ revision: 0, href: "" })
  native.ack.mockResolvedValue(undefined)
  let resolve!: () => void
  const navigate = vi.fn().mockImplementationOnce(() => new Promise<void>((done) => {
    resolve = done
  })).mockResolvedValue(undefined)
  const connection = subscribeToDesktopRoutes(navigate)
  receive({ revision: 1, href: "/board/first" })
  receive({ revision: 2, href: "/board/second?layer=now" })
  resolve()
  const off = await connection
  await vi.waitFor(() => expect(native.ack).toHaveBeenCalledExactlyOnceWith(2))
  off()
})

it("waits for the cold-start route before allowing the first screen to render", async () => {
  native.subscribe.mockReturnValue(native.off)
  native.read.mockResolvedValue({ revision: 1, href: "/board/main?layer=next" })
  native.ack.mockResolvedValue(undefined)
  let resolve!: () => void
  const navigate = vi.fn(() => new Promise<void>((done) => {
    resolve = done
  }))
  const ready = vi.fn()
  const connection = subscribeToDesktopRoutes(navigate).then((off) => {
    ready()
    return off
  })
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce())
  expect(ready).not.toHaveBeenCalled()
  resolve()
  const off = await connection
  expect(native.ack).toHaveBeenCalledExactlyOnceWith(1)
  off()
})

it("reports a cold-start failure when the notification surface mounts and leaves the route pending", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  native.subscribe.mockReturnValue(native.off)
  native.read.mockResolvedValue({ revision: 1, href: "/board/main?layer=next" })
  const navigate = vi.fn().mockRejectedValue(new Error("Navigation failed"))
  const off = await subscribeToDesktopRoutes(navigate)
  expect(native.ack).not.toHaveBeenCalled()
  const notify = vi.fn()
  const offErrors = subscribeToDesktopRouteErrors(notify)
  expect(notify).toHaveBeenCalledOnce()
  offErrors()
  const nextNotify = vi.fn()
  subscribeToDesktopRouteErrors(nextNotify)()
  expect(nextNotify).not.toHaveBeenCalled()
  off()
})

it("ignores failures from an older native read after a newer activation succeeds", async () => {
  let receive!: (request: DesktopNavigationRequest) => void
  let reject!: (error: Error) => void
  native.subscribe.mockImplementation((listener) => {
    receive = listener
    return native.off
  })
  native.read.mockImplementation(() => new Promise<DesktopNavigationRequest>((_resolve, fail) => {
    reject = fail
  }))
  native.ack.mockResolvedValue(undefined)
  const notify = vi.fn()
  const offErrors = subscribeToDesktopRouteErrors(notify)
  const connection = subscribeToDesktopRoutes(vi.fn().mockResolvedValue(undefined))
  receive({ revision: 2, href: "/board/latest" })
  reject(new Error("Old read failed"))
  const off = await connection
  await vi.waitFor(() => expect(native.ack).toHaveBeenCalledExactlyOnceWith(2))
  expect(notify).not.toHaveBeenCalled()
  offErrors()
  off()
})
