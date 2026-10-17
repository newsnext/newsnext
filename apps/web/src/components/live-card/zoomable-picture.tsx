import type { ReactNode } from "react"
import type { PictureTransform } from "./picture-zoom"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { useEffect, useRef, useState } from "react"
import { constrainPicture, initialPictureTransform, zoomPicture } from "./picture-zoom"

interface Point { x: number, y: number }

function gesture(points: Map<number, Point>): { center: Point, distance: number } {
  const [first = { x: 0, y: 0 }, second = first] = points.values()
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  }
}

export function ZoomablePicture({ src, title }: { src: string, title: string }): ReactNode {
  const viewportRef = useRef<HTMLDivElement>(null)
  const transformRef = useRef(initialPictureTransform)
  const pointersRef = useRef(new Map<number, Point>())
  const [transform, setTransform] = useState(initialPictureTransform)

  function geometry() {
    const viewport = viewportRef.current!
    const image = viewport.querySelector("img")
    return {
      width: viewport.clientWidth,
      height: viewport.clientHeight,
      imageWidth: image?.offsetWidth ?? 0,
      imageHeight: image?.offsetHeight ?? 0,
    }
  }

  function update(next: PictureTransform): void {
    transformRef.current = next
    setTransform(next)
  }

  function point(clientX: number, clientY: number): Point {
    const rect = viewportRef.current!.getBoundingClientRect()
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
  }

  useEffect(() => {
    const viewport = viewportRef.current!
    function wheel(event: WheelEvent): void {
      event.preventDefault()
      const origin = point(event.clientX, event.clientY)
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1)
      const current = transformRef.current
      update(zoomPicture(current, current.scale * Math.exp(-delta * 0.002), origin, origin, geometry()))
    }
    viewport.addEventListener("wheel", wheel, { passive: false })
    const observer = new ResizeObserver(() => update(constrainPicture(transformRef.current, geometry())))
    observer.observe(viewport)
    return () => {
      viewport.removeEventListener("wheel", wheel)
      observer.disconnect()
    }
  }, [])

  return (
    <div
      ref={viewportRef}
      className={`flex size-full touch-none items-center justify-center overflow-hidden select-none ${transform.scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
      onDoubleClick={(event) => {
        const origin = point(event.clientX, event.clientY)
        update(transformRef.current.scale > 1
          ? initialPictureTransform
          : zoomPicture(transformRef.current, 2, origin, origin, geometry()))
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        pointersRef.current.set(event.pointerId, point(event.clientX, event.clientY))
      }}
      onPointerMove={(event) => {
        if (!pointersRef.current.has(event.pointerId)) return
        const before = gesture(pointersRef.current)
        pointersRef.current.set(event.pointerId, point(event.clientX, event.clientY))
        const after = gesture(pointersRef.current)
        const current = transformRef.current
        update(zoomPicture(
          current,
          before.distance > 0 ? current.scale * after.distance / before.distance : current.scale,
          before.center,
          after.center,
          geometry(),
        ))
      }}
      onLostPointerCapture={event => pointersRef.current.delete(event.pointerId)}
    >
      <ProxiedImage
        src={src}
        alt={title}
        loading="eager"
        draggable={false}
        className="max-h-full max-w-full shrink-0 object-contain"
        style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})` }}
        onLoad={() => update(constrainPicture(transformRef.current, geometry()))}
      />
    </div>
  )
}
