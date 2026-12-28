import type { FeedParamSchema } from "@newsnext/sdk/models"
import type { FeedParamValues } from "@/lib/feed"
import { validateFeedParamPatch } from "@newsnext/source-engine/params"
import { isEqual } from "es-toolkit"
import { createMemo, createSignal, deep, snapshot } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { sanitizeFeedParamPatch } from "@/lib/feed"

export interface FeedParamsOptions {
  params?: Record<string, FeedParamSchema>
  initialValues?: FeedParamValues
  onSave: (values: FeedParamValues) => Promise<void> | void
  onReset: () => Promise<void> | void
}

export function useFeedParams(options: FeedParamsOptions) {
  const i18n = useI18n()
  const incoming = createMemo(() => sanitizeFeedParamPatch(snapshot(deep(options.initialValues ?? {})), options.params), { equals: isEqual })
  const [saved, setSaved] = createSignal(() => incoming())
  // Only edited fields shadow incoming values. Cancel reveals the latest saved values.
  const [changes, setChanges] = createSignal<FeedParamValues>({})
  const draft = createMemo(() => ({ ...saved(), ...sanitizeFeedParamPatch(changes(), options.params) }))

  function update(key: string, value: unknown) {
    const next = { ...changes() }
    const original = saved()[key] ?? options.params?.[key]?.default
    if (isEqual(value, original) || (typeof original === "number" && value === String(original)))
      delete next[key]
    else
      next[key] = value
    setChanges(next)
  }

  const validation = createMemo(() => {
    const values = draft()
    const result = validateFeedParamPatch(options.params, values)
    const errors = result.errors
    for (const [key, value] of Object.entries(values)) {
      const param = options.params?.[key]
      if (param?.type !== "number" || (value !== "" && !errors[key])) continue
      // A cleared input is unfinished even if zero is allowed by the schema.
      const number = Number(value)
      if (value === "" || !Number.isFinite(number)) errors[key] = i18n.t("enterNumber")
      else if (param.min !== undefined && number < param.min) errors[key] = i18n.t("numberMin", { min: param.min })
      else if (param.max !== undefined && number > param.max) errors[key] = i18n.t("numberMax", { max: param.max })
    }
    const pending = result.valid && !Object.keys(errors).length && !isEqual(saved(), result.values) ? result.values : undefined
    return { errors, pending }
  })

  const save = createMemo(() => {
    const next = validation().pending
    if (!next) return
    return async () => {
      await options.onSave(next)
      setSaved(next)
    }
  })
  async function reset() {
    await options.onReset()
    setSaved({})
  }
  return { draft, update, errors: () => validation().errors, save, reset, discard: () => setChanges({}) }
}
