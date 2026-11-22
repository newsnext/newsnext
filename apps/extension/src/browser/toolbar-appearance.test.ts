import { beforeEach, expect, it, vi } from "bun:test"
import { ToolbarAppearance } from "./toolbar-appearance"

const native = vi.hoisted(() => ({ setIcon: vi.fn(), setBadgeBackgroundColor: vi.fn(), setBadgeTextColor: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({ browser: { action: native } }))

beforeEach(() => {
  native.setIcon.mockReset().mockResolvedValue(undefined)
  native.setBadgeBackgroundColor.mockReset().mockResolvedValue(undefined)
  native.setBadgeTextColor.mockReset().mockResolvedValue(undefined)
})

it("syncs the global icon and badge colors and skips unchanged colors", async () => {
  const icon = new ToolbarAppearance()
  await icon.update("purple")
  await icon.update("purple")
  expect(native.setIcon).toHaveBeenCalledExactlyOnceWith({ path: { 32: "icon/colors/purple.png" } })
  expect(native.setBadgeBackgroundColor).toHaveBeenCalledExactlyOnceWith({ color: "#ad46ff" })
  expect(native.setBadgeTextColor).toHaveBeenCalledExactlyOnceWith({ color: "#ffffff" })
  await expect(icon.update("../../other")).rejects.toThrow("Invalid App icon color")
  expect(native.setIcon).toHaveBeenCalledOnce()
  expect(native.setBadgeBackgroundColor).toHaveBeenCalledOnce()
  expect(native.setBadgeTextColor).toHaveBeenCalledOnce()
})

it("updates badge colors independently when an icon call remains pending", async () => {
  const first = Promise.withResolvers<void>()
  const firstBackground = Promise.withResolvers<void>()
  native.setIcon.mockReturnValueOnce(first.promise)
  native.setBadgeBackgroundColor.mockReturnValueOnce(firstBackground.promise)
  const icon = new ToolbarAppearance()
  const purple = icon.update("purple")
  await vi.waitFor(() => expect(native.setIcon).toHaveBeenCalledOnce())
  await icon.update("blue")
  await icon.update("teal")
  expect(native.setIcon.mock.calls.map(([options]) => options.path[32])).toEqual(["icon/colors/purple.png", "icon/colors/blue.png", "icon/colors/teal.png"])
  expect(native.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: "#00bba7" })
  firstBackground.resolve()
  await vi.waitFor(() => expect(native.setBadgeBackgroundColor).toHaveBeenCalledTimes(4))
  expect(native.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: "#00bba7" })
  expect(native.setBadgeTextColor).toHaveBeenLastCalledWith({ color: "#ffffff" })
  first.resolve()
  await purple
  expect(native.setIcon.mock.lastCall?.[0].path[32]).toBe("icon/colors/teal.png")
})

it("restores the newest color when browser calls complete out of order", async () => {
  const purple = Promise.withResolvers<void>()
  const blue = Promise.withResolvers<void>()
  const teal = Promise.withResolvers<void>()
  const completions = [purple.promise, blue.promise, teal.promise]
  let visible: string | undefined
  native.setIcon.mockImplementation((options) => {
    const completion = completions.shift() ?? Promise.resolve()
    return completion.then(() => {
      visible = options.path[32]
    })
  })
  const icon = new ToolbarAppearance()
  const updates = [icon.update("purple"), icon.update("blue"), icon.update("teal")]
  teal.resolve()
  await updates[2]
  purple.resolve()
  await updates[0]
  expect(visible).toBe("icon/colors/teal.png")
  blue.resolve()
  await updates[1]
  expect(visible).toBe("icon/colors/teal.png")
})

it("does not discard a newer request for the same color when an older update fails", async () => {
  const first = Promise.withResolvers<void>()
  native.setIcon.mockReturnValueOnce(first.promise)
  const icon = new ToolbarAppearance()
  const purple = icon.update("purple")
  await vi.waitFor(() => expect(native.setIcon).toHaveBeenCalledOnce())
  await icon.update("blue")
  await icon.update("purple")
  const rejected = expect(purple).rejects.toThrow("Unavailable")
  first.reject(new Error("Unavailable"))
  await rejected
  await icon.update("purple")
  expect(native.setIcon.mock.calls.map(([options]) => options.path[32])).toEqual(["icon/colors/purple.png", "icon/colors/blue.png", "icon/colors/purple.png"])
})

it("retries a failed icon update after reconnecting with the same color", async () => {
  native.setIcon.mockRejectedValueOnce(new Error("Unavailable"))
  const icon = new ToolbarAppearance()
  await expect(icon.update("blue")).rejects.toThrow("Unavailable")
  await icon.update("blue")
  expect(native.setIcon).toHaveBeenCalledTimes(2)
})
