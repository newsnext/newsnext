export { createFeedFetch } from "../request/fetch"
export {
  resolveFeedUrl,
} from "./base-url"
export {
  assertNetworkCapability,
  matchesCapabilityHost,
  validateFeedRequestRules,
} from "./capabilities"
export { parseEmbeddedJson } from "./embedded-json"
export { applyFieldTransforms } from "./field-transforms"
export {
  validateFeedLoaderOutput,
  validateNewsItems,
} from "./loader-result"
export { compileFeedMetadata, resolveFeedMetadata } from "./metadata"
export {
  parseFeedParams,
  parseFeedParamValue,
  validateFeedParamDefinitions,
  validateFeedParamPatch,
  validateFeedParamValue,
} from "./params"
export type {
  FeedParamsValidationResult,
  FeedParamValidationResult,
} from "./params"
export { resolveRadarPageParamValue } from "./radar-page"
export {
  compileFeedTemplate,
  compileFeedTemplateValue,
  createFeedTemplateScope,
  isTemplate,
  reportTemplateError,
  TemplateRenderError,
  TemplateValidationError,
} from "./template"
export type {
  CompiledFeedTemplate,
  CompiledFeedTemplateValue,
  FeedTemplateCompileOptions,
  FeedTemplateSlot,
  InterpolatedValue,
  TemplateOutput,
} from "./template"

export {
  compileFeedRegex,
  validateFeedRegexInput,
} from "@newsnext/shared/source-regex"
