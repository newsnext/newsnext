/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { ZoomablePicture } from "./zoomable-picture"

const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}

async function mountPicture() {
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <ZoomablePicture src="https://example.com/picture.jpg" title="Picture" />, root))
  await settle()
  const viewport = root.firstElementChild as HTMLDivElement
  const image = viewport.querySelector("img")!
  Object.defineProperties(viewport, { clientWidth: { value: 400 }, clientHeight: { value: 300 } })
  Object.defineProperties(image, { offsetWidth: { value: 400 }, offsetHeight: { value: 200 } })
  vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300))
  image.dispatchEvent(new Event("load"))
  viewport.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 200, clientY: 150 }))
  await settle()
  expect(image.style.transform).toBe("translate(0px, 0px) scale(2)")
  return { viewport, image }
}

it("pans a zoomed image with the mouse", async () => {
  const { viewport, image } = await mountPicture()
  // Missing or boolean-false attributes leave images natively draggable.
  expect(image.getAttribute("draggable")).toBe("false")
  image.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, pointerType: "mouse", button: 0, clientX: 200, clientY: 150 }))
  expect(viewport.hasPointerCapture(1)).toBe(true)
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 280, clientY: 180 }))
  await settle()
  expect(image.style.transform).toBe("translate(80px, 30px) scale(2)")
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 800, clientY: 600 }))
  await settle()
  expect(image.style.transform).toBe("translate(200px, 50px) scale(2)")
  viewport.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 }))
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, pointerType: "mouse", clientX: 200, clientY: 150 }))
  await settle()
  expect(image.style.transform).toBe("translate(200px, 50px) scale(2)")
})
