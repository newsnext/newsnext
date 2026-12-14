import { describe, expect, it } from "bun:test"
import { constrainPicture, initialPictureTransform, zoomPicture } from "./picture-zoom"

const geometry = { width: 400, height: 300, imageWidth: 400, imageHeight: 200 }

describe("picture zoom", () => {
  it("keeps the image point under the pointer when zooming", () => {
    expect(zoomPicture(initialPictureTransform, 2, { x: 50, y: 20 }, { x: 50, y: 20 }, geometry))
      .toEqual({ scale: 2, x: -50, y: -20 })
  })

  it("combines pinch zoom with midpoint movement", () => {
    expect(zoomPicture({ scale: 2, x: -20, y: 10 }, 3, { x: 40, y: 10 }, { x: 60, y: 30 }, geometry))
      .toEqual({ scale: 3, x: -30, y: 30 })
  })

  it("constrains dragging to the rendered image edges including letterboxing", () => {
    expect(constrainPicture({ scale: 2, x: 500, y: -500 }, geometry))
      .toEqual({ scale: 2, x: 200, y: -50 })
    expect(constrainPicture({ scale: 1.2, x: 80, y: 40 }, geometry))
      .toEqual({ scale: 1.2, x: 40, y: 0 })
  })

  it("returns to fit without leftover translation", () => {
    expect(zoomPicture({ scale: 2, x: 100, y: -40 }, 0.5, { x: 80, y: 30 }, { x: 80, y: 30 }, geometry))
      .toEqual(initialPictureTransform)
  })

  it("zooms without an upper limit", () => {
    const origin = { x: 20, y: 10 }
    const zoomed = zoomPicture(initialPictureTransform, 10, origin, origin, geometry)
    expect(zoomed).toEqual({ scale: 10, x: -180, y: -90 })
    expect(zoomPicture(zoomed, 100, origin, origin, geometry))
      .toEqual({ scale: 100, x: -1980, y: -990 })
  })
})
