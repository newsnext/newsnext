export { createSourceFetch } from "../request/fetch"
export {
  resolveSourceUrl,
} from "./base-url"
export {
  assertNetworkCapability,
  matchesCapabilityHost,
  validateSourceRequestRules,
} from "./capabilities"
export { parseEmbeddedJson } from "./embedded-json"
export { applyFieldTransforms } from "./field-transforms"
export {
  validateNewsItems,
  validateSourceLoaderOutput,
} from "./loader-result"
export {
  parseSourceParams,
  parseSourceParamValue,
  validateSourceParamDefinitions,
  validateSourceParamPatch,
  validateSourceParamValue,
} from "./params"
export type {
  SourceParamsValidationResult,
  SourceParamValidationResult,
} from "./params"
export { resolveRadarPageParamValue } from "./radar-page"
export {
  compileSourceTemplate,
  compileSourceTemplateValue,
  createSourceTemplateScope,
  isTemplate,
  reportTemplateError,
  TemplateRenderError,
  TemplateValidationError,
} from "./template"
export type {
  CompiledSourceTemplate,
  CompiledSourceTemplateValue,
  InterpolatedValue,
  SourceTemplateCompileOptions,
  SourceTemplateSlot,
  TemplateOutput,
} from "./template"

export {
  compileSourceRegex,
  validateSourceRegexInput,
} from "@newsnext/shared/source-regex"
