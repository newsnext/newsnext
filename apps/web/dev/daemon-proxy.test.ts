import type { IncomingMessage, ServerResponse } from "node:http"
import { rpcCall } from "@newsnext/daemon/development"
import { beforeEach, expect, it, vi } from "vitest"
import { developmentProxy, developmentProxyHeaders } from "./daemon-proxy.ts"

vi.mock(import("@newsnext/daemon/development"), async importOriginal => ({ ...await importOriginal(), rpcCall: vi.fn() }))
const backend = { localAddress: "http://127.0.0.1:7332", enabled: true, lanAccess: true }
beforeEach(() => vi.mocked(rpcCall).mockReset())

it.each([
  ["127.0.0.1:3012", "::ffff:127.0.0.1", "127.0.0.1:7332"],
  ["localhost:3012", "::1", "localhost:7332"],
  ["192.168.1.10:3012", "192.168.1.20", "192.168.1.10:7332"],
  ["[fd00::10]:3012", "fd00::20", "[fd00::10]:7332"],
])("keeps backend routing separate from the requested Web host: %s", (host, remoteAddress, upstreamHost) => {
  expect(developmentProxyHeaders(backend, { host, remoteAddress, origin: `http://${host}`, path: "/api/rpc" })).toEqual({
    target: backend.localAddress,
    host: upstreamHost,
    origin: `http://${upstreamHost}`,
  })
})

it.each([
  [{ ...backend, lanAccess: false }, "192.168.1.10:3012", "192.168.1.20"],
  [{ ...backend, enabled: false }, "192.168.1.10:3012", "192.168.1.20"],
  [backend, "127.0.0.1:3012", "192.168.1.20"],
  [backend, "localhost:3012", "192.168.1.20"],
  [backend, "192.168.1.10:3012", undefined],
])("rejects disabled LAN access and remote requests with loopback Hosts", (settings, host, remoteAddress) => {
  expect(() => developmentProxyHeaders(settings, { host, remoteAddress, path: "/api/auth" })).toThrow()
})

it("rejects foreign API origins while allowing sandboxed Insight resources", () => {
  const request = { host: "192.168.1.10:3012", remoteAddress: "192.168.1.20", origin: "null" }
  expect(() => developmentProxyHeaders(backend, { ...request, path: "/api/rpc" })).toThrow("Origin rejected")
  expect(developmentProxyHeaders(backend, { ...request, path: "/insights/test/index.html" }).host).toBe("192.168.1.10:7332")
})

function harness() {
  const options = developmentProxy("test-endpoint")["/api"]!
  options.configure!({} as never, options)
  const request = {
    headers: { host: "192.168.1.10:3012", origin: "http://192.168.1.10:3012" },
    socket: { remoteAddress: "192.168.1.20" },
    url: "/api/auth",
  }
  const response = { writeHead: vi.fn(), end: vi.fn() }
  return { options, request, response }
}
async function bypass(value: ReturnType<typeof harness>) {
  return value.options.bypass!(value.request as unknown as IncomingMessage, value.response as unknown as ServerResponse, value.options)
}

it("discovers changed ports and access settings on the next request", async () => {
  vi.mocked(rpcCall)
    .mockResolvedValueOnce(backend)
    .mockResolvedValueOnce({ ...backend, localAddress: "http://127.0.0.1:7444" })
    .mockResolvedValueOnce({ ...backend, lanAccess: false })
  const first = harness()
  await bypass(first)
  expect(first.options.target).toBe(backend.localAddress)
  expect(first.request.headers.host).toBe("192.168.1.10:7332")
  const next = { ...harness(), options: first.options }
  await bypass(next)
  expect(next.options.target).toBe("http://127.0.0.1:7444")
  expect(next.request.headers.host).toBe("192.168.1.10:7444")
  const denied = { ...harness(), options: first.options }
  await bypass(denied)
  expect(denied.response.writeHead).toHaveBeenCalledWith(403, expect.anything())
  expect(denied.request.headers.host).toBe("192.168.1.10:3012")
})
