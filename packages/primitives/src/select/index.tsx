import type { FormControlDescriptionCommonProps as SelectDescriptionCommonProps, FormControlDescriptionOptions as SelectDescriptionOptions, FormControlDescriptionProps as SelectDescriptionProps, FormControlDescriptionRenderProps as SelectDescriptionRenderProps, FormControlErrorMessageCommonProps as SelectErrorMessageCommonProps, FormControlErrorMessageOptions as SelectErrorMessageOptions, FormControlErrorMessageProps as SelectErrorMessageProps, FormControlErrorMessageRenderProps as SelectErrorMessageRenderProps } from "../form-control/index.ts"
import type { ListboxItemCommonProps as SelectItemCommonProps, ListboxItemDescriptionCommonProps as SelectItemDescriptionCommonProps, ListboxItemDescriptionOptions as SelectItemDescriptionOptions, ListboxItemDescriptionProps as SelectItemDescriptionProps, ListboxItemDescriptionRenderProps as SelectItemDescriptionRenderProps, ListboxItemIndicatorCommonProps as SelectItemIndicatorCommonProps, ListboxItemIndicatorOptions as SelectItemIndicatorOptions, ListboxItemIndicatorProps as SelectItemIndicatorProps, ListboxItemIndicatorRenderProps as SelectItemIndicatorRenderProps, ListboxItemLabelCommonProps as SelectItemLabelCommonProps, ListboxItemLabelOptions as SelectItemLabelOptions, ListboxItemLabelProps as SelectItemLabelProps, ListboxItemLabelRenderProps as SelectItemLabelRenderProps, ListboxItemOptions as SelectItemOptions, ListboxItemProps as SelectItemProps, ListboxItemRenderProps as SelectItemRenderProps, ListboxSectionProps as SelectSectionProps } from "../listbox/index.tsx"
import type { PopperArrowCommonProps as SelectArrowCommonProps, PopperArrowOptions as SelectArrowOptions, PopperArrowProps as SelectArrowProps, PopperArrowRenderProps as SelectArrowRenderProps } from "../popper/index.tsx"
import type {
  SelectBaseItemComponentProps as SelectRootItemComponentProps,
  SelectBaseSectionComponentProps as SelectRootSectionComponentProps,
} from "./select-base.tsx"
import type { SelectContentCommonProps, SelectContentOptions, SelectContentProps, SelectContentRenderProps } from "./select-content.tsx"
import type { SelectHiddenSelectProps } from "./select-hidden-select.tsx"
import type { SelectIconCommonProps, SelectIconOptions, SelectIconProps, SelectIconRenderProps } from "./select-icon.tsx"
import type { SelectLabelCommonProps, SelectLabelOptions, SelectLabelProps, SelectLabelRenderProps } from "./select-label.tsx"
import type { SelectListboxCommonProps, SelectListboxOptions, SelectListboxProps, SelectListboxRenderProps } from "./select-listbox.tsx"
import type { SelectPortalProps } from "./select-portal.tsx"
import type { SelectMultipleSelectionOptions, SelectRootCommonProps, SelectRootOptions, SelectRootProps, SelectRootRenderProps, SelectSingleSelectionOptions } from "./select-root.tsx"
import type { SelectTriggerCommonProps, SelectTriggerOptions, SelectTriggerProps, SelectTriggerRenderProps } from "./select-trigger.tsx"
import type { SelectValueCommonProps, SelectValueOptions, SelectValueProps, SelectValueRenderProps } from "./select-value.tsx"
import {
  FormControlDescription as Description,
  FormControlErrorMessage as ErrorMessage,

} from "../form-control/index.ts"
import {
  Item,
  ItemDescription,
  ItemIndicator,
  ItemLabel,
  Section,

} from "../listbox/index.tsx"
import {
  Arrow,

} from "../popper/index.tsx"
import {
  SelectContent as Content,

} from "./select-content.tsx"
import {
  SelectHiddenSelect as HiddenSelect,

} from "./select-hidden-select.tsx"
import {
  SelectIcon as Icon,

} from "./select-icon.tsx"
import {
  SelectLabel as Label,

} from "./select-label.tsx"
import {
  SelectListbox as Listbox,

} from "./select-listbox.tsx"
import {
  SelectPortal as Portal,

} from "./select-portal.tsx"
import {
  SelectRoot as Root,

} from "./select-root.tsx"
import {

  SelectTrigger as Trigger,
} from "./select-trigger.tsx"
import {

  SelectValue as Value,
} from "./select-value.tsx"

export type {
  SelectArrowCommonProps,
  SelectArrowOptions,
  SelectArrowProps,
  SelectArrowRenderProps,
  SelectContentCommonProps,
  SelectContentOptions,
  SelectContentProps,
  SelectContentRenderProps,
  SelectDescriptionCommonProps,
  SelectDescriptionOptions,
  SelectDescriptionProps,
  SelectDescriptionRenderProps,
  SelectErrorMessageCommonProps,
  SelectErrorMessageOptions,
  SelectErrorMessageProps,
  SelectErrorMessageRenderProps,
  SelectHiddenSelectProps,
  SelectIconCommonProps,
  SelectIconOptions,
  SelectIconProps,
  SelectIconRenderProps,
  SelectItemCommonProps,
  SelectItemDescriptionCommonProps,
  SelectItemDescriptionOptions,
  SelectItemDescriptionProps,
  SelectItemDescriptionRenderProps,
  SelectItemIndicatorCommonProps,
  SelectItemIndicatorOptions,
  SelectItemIndicatorProps,
  SelectItemIndicatorRenderProps,
  SelectItemLabelCommonProps,
  SelectItemLabelOptions,
  SelectItemLabelProps,
  SelectItemLabelRenderProps,
  SelectItemOptions,
  SelectItemProps,
  SelectItemRenderProps,
  SelectLabelCommonProps,
  SelectLabelOptions,
  SelectLabelProps,
  SelectLabelRenderProps,
  SelectListboxCommonProps,
  SelectListboxOptions,
  SelectListboxProps,
  SelectListboxRenderProps,
  SelectMultipleSelectionOptions,
  SelectPortalProps,
  SelectRootCommonProps,
  SelectRootItemComponentProps,
  SelectRootOptions,
  SelectRootProps,
  SelectRootRenderProps,
  SelectRootSectionComponentProps,
  SelectSectionProps,
  SelectSingleSelectionOptions,
  SelectTriggerCommonProps,
  SelectTriggerOptions,
  SelectTriggerProps,
  SelectTriggerRenderProps,
  SelectValueCommonProps,
  SelectValueOptions,
  SelectValueProps,
  SelectValueRenderProps,
}

export {
  Arrow,
  Content,
  Description,
  ErrorMessage,
  HiddenSelect,
  Icon,
  Item,
  ItemDescription,
  ItemIndicator,
  ItemLabel,
  Label,
  Listbox,
  Portal,
  Root,
  Section,
  Trigger,
  Value,
}

export const Select = Object.assign(Root, {
  Arrow,
  Content,
  Description,
  ErrorMessage,
  HiddenSelect,
  Icon,
  Item,
  ItemDescription,
  ItemIndicator,
  ItemLabel,
  Label,
  Listbox,
  Portal,
  Section,
  Trigger,
  Value,
})

/**
 * API will most change
 */
export {
  type SelectContextValue,
  useSelectContext,
} from "./select-context.tsx"
