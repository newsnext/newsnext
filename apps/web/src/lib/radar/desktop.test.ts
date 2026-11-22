import type { DesktopRadarRequest } from "@/lib/mygo.gen"
import { beforeEach, expect, it, vi } from "bun:test"
import { subscribeToRadarRequests } from "./desktop"

const native = vi.hoisted(() => ({ desktop: vi.fn(() => true), read: vi.fn(), subscribe: vi.fn(), off: vi.fn() }))
vi.mock("@/lib/desktop/index", () => ({ isDesktop: native.desktop }))
vi.mock("@/lib/mygo.gen", () => ({ Desktop: { getRadar: native.read }, events: { desktopRadarRequested: { on: native.subscribe } } }))

const request = (revision: number): DesktopRadarRequest => ({ revision, connection: { backend: "http://127.0.0.1:7332", token: `session-${revision}` } })
beforeEach(() => vi.resetAllMocks())

it("subscribes before reading the cold-start request and rejects stale reads", async () => {
  const initial = Promise.withResolvers<DesktopRadarRequest>()
  let update!: (request: DesktopRadarRequest) => void
  native.subscribe.mockImplementation((listener) => {
    update = listener
    return native.off
  })
  native.read.mockReturnValue(initial.promise)
  const receive = vi.fn()
  const off = subscribeToRadarRequests(receive)
  update(request(2))
  initial.resolve(request(1))
  await initial.promise
  update(request(2))
  expect(receive).toHaveBeenCalledExactlyOnceWith(request(2))
  off()
  update(request(3))
  expect(receive).toHaveBeenCalledOnce()
  expect(native.off).toHaveBeenCalledOnce()
})

it("does not deliver a pending initial read after unmount", async () => {
  const initial = Promise.withResolvers<DesktopRadarRequest>()
  native.subscribe.mockReturnValue(native.off)
  native.read.mockReturnValue(initial.promise)
  const receive = vi.fn()
  const off = subscribeToRadarRequests(receive)
  off()
  initial.resolve(request(1))
  await initial.promise
  expect(receive).not.toHaveBeenCalled()
})

it("ignores delayed events for an already acknowledged request", async () => {
  let update!: (request: DesktopRadarRequest) => void
  native.subscribe.mockImplementation((listener) => {
    update = listener
    return native.off
  })
  native.read.mockResolvedValue({ revision: 3, connection: null })
  const receive = vi.fn()
  const off = subscribeToRadarRequests(receive)
  await Promise.resolve()
  update(request(2))
  expect(receive).not.toHaveBeenCalled()
  update(request(4))
  expect(receive).toHaveBeenCalledExactlyOnceWith(request(4))
  off()
})

it("keeps LAN Web separate from native Radar requests", () => {
  native.desktop.mockReturnValue(false)
  subscribeToRadarRequests(vi.fn())()
  expect(native.read).not.toHaveBeenCalled()
  expect(native.subscribe).not.toHaveBeenCalled()
})
