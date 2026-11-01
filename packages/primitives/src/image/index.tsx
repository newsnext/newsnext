import type { ImageFallbackCommonProps, ImageFallbackOptions, ImageFallbackProps, ImageFallbackRenderProps } from "./image-fallback.tsx"
import type { ImageImgCommonProps, ImageImgOptions, ImageImgProps, ImageImgRenderProps } from "./image-img.tsx"
import type { ImageRootCommonProps, ImageRootOptions, ImageRootProps, ImageRootRenderProps } from "./image-root.tsx"
import {
  ImageFallback as Fallback,

} from "./image-fallback.tsx"
import {

  ImageImg as Img,
} from "./image-img.tsx"
import {

  ImageRoot as Root,
} from "./image-root.tsx"

export type {
  ImageFallbackCommonProps,
  ImageFallbackOptions,
  ImageFallbackProps,
  ImageFallbackRenderProps,
  ImageImgCommonProps,
  ImageImgOptions,
  ImageImgProps,
  ImageImgRenderProps,
  ImageRootCommonProps,
  ImageRootOptions,
  ImageRootProps,
  ImageRootRenderProps,
}
export { Fallback, Img, Root }

export const Image = Object.assign(Root, {
  Fallback,
  Img,
})

/**
 * API will most change
 */
export { type ImageContextValue, useImageContext } from "./image-context.tsx"
