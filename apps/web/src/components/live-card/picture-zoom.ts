export interface PictureTransform {
  scale: number
  x: number
  y: number
}

export interface PictureGeometry {
  width: number
  height: number
  imageWidth: number
  imageHeight: number
}

export const initialPictureTransform: PictureTransform = { scale: 1, x: 0, y: 0 }

export function constrainPicture(transform: PictureTransform, geometry: PictureGeometry): PictureTransform {
  const scale = Math.max(1, transform.scale)
  const maxX = Math.max(0, (geometry.imageWidth * scale - geometry.width) / 2)
  const maxY = Math.max(0, (geometry.imageHeight * scale - geometry.height) / 2)
  return {
    scale,
    x: maxX === 0 ? 0 : Math.max(-maxX, Math.min(maxX, transform.x)),
    y: maxY === 0 ? 0 : Math.max(-maxY, Math.min(maxY, transform.y)),
  }
}

// Coordinates are relative to the viewport center; keep the touched image point anchored.
export function zoomPicture(
  transform: PictureTransform,
  scale: number,
  origin: { x: number, y: number },
  target: { x: number, y: number },
  geometry: PictureGeometry,
): PictureTransform {
  const nextScale = Math.max(1, scale)
  const ratio = nextScale / transform.scale
  return constrainPicture({
    scale: nextScale,
    x: target.x - (origin.x - transform.x) * ratio,
    y: target.y - (origin.y - transform.y) * ratio,
  }, geometry)
}
