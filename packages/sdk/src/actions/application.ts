import type { Board, BoardDeleteInput, LiveCard, LiveCardDefaults, LiveWidget } from "../models/index.js"
import * as Type from "typebox"
import { CATEGORY_IDS, COLORS, MIN_WIDGET_WIDTH } from "../models/index.js"
import { feedDescriptorSchema, feedListSchema, sourceDescriptorSchema, sourceListSchema } from "../schemas/catalog.js"
import { strictObject } from "../schemas/common.js"
import { feedMetadataDefinition, feedTitleDefinition } from "../schemas/source-metadata.js"
import { defineActionContract } from "./definition.js"
import { BoardIdInput, BoardIdParam, CardIdInput, CardIdParam, EmptyObject, FeedIdParam, Identifier, LiveWidgetIdInput, LiveWidgetIdParam, RecordValue, SourceIdParam, stringEnum, TargetBoardIdParam, WidgetIdParam } from "./schema.js"

const PlacementFilter = strictObject({ boardId: Type.Optional(BoardIdParam) })

const BoardAutoCollectionSchema = strictObject({
  enabled: Type.Boolean(),
  intervalMs: Type.Integer({ minimum: 60_000, maximum: 86_400_000 }),
})

const BoardConfigurationFields = {
  autoCollection: Type.Optional(BoardAutoCollectionSchema),
  color: Type.Optional(stringEnum(COLORS)),
  layer: Type.Optional(stringEnum(["now", "next"] as const)),
}

const CardDefaultsSchema = Type.Unsafe<LiveCardDefaults>(strictObject(Type.Omit(feedMetadataDefinition, ["type"]).properties))
const LiveCardMetadataSchema = strictObject({
  title: Type.Optional(feedTitleDefinition),
  badge: Type.Optional(Type.String()),
  desc: Type.Optional(Type.String()),
  home: Type.Optional(Type.String()),
})

const LiveCardOverrides = {
  params: Type.Optional(RecordValue),
  metadata: Type.Optional(LiveCardMetadataSchema),
}

const BrowserConnectionOverride = Type.Optional(Type.Union([Identifier, Type.Null()], {
  description: "Saved connection ID from client.status().browsers. Set null to follow the default connection.",
}))

const LiveCardCreationParams = strictObject({
  browserConnectionId: Type.Optional(Identifier),
  defaultMetadata: Type.Optional(CardDefaultsSchema),
  ...LiveCardOverrides,
  feedId: FeedIdParam,
})

const WidgetLayout = strictObject({
  height: Type.Integer({ minimum: 1, maximum: 100 }),
  width: Type.Integer({ minimum: MIN_WIDGET_WIDTH, maximum: 12 }),
})
const WidgetSizeFields = Type.Partial(WidgetLayout).properties

const SourceIdentityResult = strictObject({
  category: Type.Optional(stringEnum(CATEGORY_IDS)),
  color: stringEnum(COLORS),
  icon: Type.Optional(Type.String()),
  title: Type.String(),
})

const PlacementFields = {
  id: Identifier,
  boardId: Identifier,
  browserConnectionId: Type.Optional(Identifier),
  createdAt: Type.Integer({ minimum: 0 }),
}

const LiveCardResult = Type.Unsafe<LiveCard>(strictObject({
  ...PlacementFields,
  ...LiveCardOverrides,
  defaultMetadata: Type.Optional(CardDefaultsSchema),
  source: SourceIdentityResult,
  feedId: Identifier,
  historyScopeId: Identifier,
}))

const LiveWidgetMetadataResult = strictObject({
  icon: Type.Optional(Type.String()),
  badge: Type.Optional(Type.String()),
  color: Type.Optional(stringEnum(COLORS)),
  desc: Type.Optional(Type.String()),
  home: Type.Optional(Type.String()),
  title: Type.Optional(Type.String()),
})

const LiveWidgetOverrides = {
  params: Type.Optional(RecordValue),
  metadata: Type.Optional(LiveWidgetMetadataResult),
}

const LiveWidgetResult = Type.Unsafe<LiveWidget>(strictObject({
  ...PlacementFields,
  ...LiveWidgetOverrides,
  layout: WidgetLayout,
  widgetId: Identifier,
}))

const BoardResult = Type.Unsafe<Board>(strictObject({
  autoCollection: Type.Optional(BoardAutoCollectionSchema),
  color: stringEnum(COLORS),
  createdAt: Type.Number(),
  layer: stringEnum(["now", "next"] as const),
  id: Identifier,
  name: Identifier,
  nowLayer: strictObject({
    liveCards: Type.Array(LiveCardResult),
  }),
  nextLayer: strictObject({
    liveWidgets: Type.Array(LiveWidgetResult),
  }),
}))

const boardCreateAction = defineActionContract({
  name: "board.create",
  kind: "mutation",
  description: "Create a Board and optional configured LiveCards in input order. Returns the created Board so callers can verify without a follow-up query.",
  params: strictObject({
    ...BoardConfigurationFields,
    liveCards: Type.Optional(Type.Array(LiveCardCreationParams)),
    name: Identifier,
  }),
  result: BoardResult,
})

const boardImportOpmlAction = defineActionContract({
  name: "board.importOpml",
  kind: "mutation",
  description: "Import OPML XML into a new Board with RSS LiveCards. The daemon parses and validates the document, deduplicates feed URLs and creates the Board atomically. Uses the built-in rss:feed Feed. Returns the created Board.",
  params: strictObject({ xml: Type.String({ minLength: 1 }) }),
  result: BoardResult,
})

const boardUpdateAction = defineActionContract({
  name: "board.update",
  kind: "mutation",
  description: "Update and return a Board. Supply at least one of name, color, layer or autoCollection.",
  params: Type.Object({
    ...BoardConfigurationFields,
    boardId: BoardIdParam,
    name: Type.Optional(Identifier),
  }, { additionalProperties: false, minProperties: 2 }),
  result: BoardResult,
})

const BoardDeleteParams = Type.Unsafe<BoardDeleteInput>(Type.Union([
  strictObject({
    boardId: BoardIdParam,
    deleteContents: Type.Literal(true),
  }),
  strictObject({
    boardId: BoardIdParam,
    targetBoardId: TargetBoardIdParam,
  }),
]))

const boardDeleteAction = defineActionContract({
  name: "board.delete",
  kind: "mutation",
  description: "Delete a Board. Pass deleteContents: true to remove all LiveCards and LiveWidgets, or targetBoardId to transfer both.",
  params: BoardDeleteParams,
  result: EmptyObject,
})

const liveCardSetOrderAction = defineActionContract({
  name: "liveCard.setOrder",
  kind: "mutation",
  description: "Set the complete manual LiveCard order for a Board's Now Layer. Returns the ordered cards so callers can verify without a follow-up query.",
  params: strictObject({
    boardId: BoardIdParam,
    cardIds: Type.Array(CardIdParam, { description: "Every LiveCard in the Board exactly once, in display order." }),
  }),
  result: Type.Array(LiveCardResult),
})

const liveCardReorderAction = defineActionContract({
  name: "liveCard.reorder",
  kind: "mutation",
  description: "Move one card before another card in the same Board, or to the end with beforeId: null. Applies to the current order and preserves the order of other cards.",
  params: strictObject({
    boardId: BoardIdParam,
    cardId: CardIdParam,
    beforeId: Type.Union([CardIdParam, Type.Null()]),
  }),
  result: EmptyObject,
})

const liveWidgetReorderAction = defineActionContract({
  name: "liveWidget.reorder",
  kind: "mutation",
  description: "Move one Widget before another placement in the same Board, or to the end with beforeId: null. Preserves other placements' order and sizes.",
  params: strictObject({
    boardId: BoardIdParam,
    liveWidgetId: LiveWidgetIdParam,
    beforeId: Type.Union([LiveWidgetIdParam, Type.Null()]),
  }),
  result: EmptyObject,
})

const liveWidgetCreateAction = defineActionContract({
  name: "liveWidget.create",
  kind: "mutation",
  description: "Create a configured LiveWidget in one Board's Next Layer. The placement prepends before existing Widgets; omitted size fields default to 2. Returns the created LiveWidget so callers can verify without a follow-up query.",
  params: strictObject({
    boardId: BoardIdParam,
    browserConnectionId: Type.Optional(Identifier),
    ...WidgetSizeFields,
    ...LiveWidgetOverrides,
    widgetId: WidgetIdParam,
  }),
  result: LiveWidgetResult,
})

const liveWidgetListAction = defineActionContract({
  name: "liveWidget.list",
  kind: "query",
  description: "List configured LiveWidgets in display order, optionally filtered by boardId.",
  params: PlacementFilter,
  result: Type.Array(LiveWidgetResult),
})

const liveWidgetMoveAction = defineActionContract({
  name: "liveWidget.move",
  kind: "mutation",
  description: "Move a Widget placement to another Board while preserving its settings and size. Returns the moved placement (with its new Board ID).",
  params: strictObject({ targetBoardId: TargetBoardIdParam, liveWidgetId: LiveWidgetIdParam }),
  result: LiveWidgetResult,
})

const liveWidgetDeleteAction = defineActionContract({
  name: "liveWidget.delete",
  kind: "mutation",
  description: "Remove a local Widget from a Board's Next Layer.",
  params: LiveWidgetIdInput,
  result: EmptyObject,
})

const liveWidgetConfigureAction = defineActionContract({
  name: "liveWidget.configure",
  kind: "mutation",
  description: "Update a LiveWidget. Supply at least one of params, metadata or browserConnectionId. Use null to reset an override.",
  params: Type.Object({
    liveWidgetId: LiveWidgetIdParam,
    browserConnectionId: BrowserConnectionOverride,
    params: Type.Optional(Type.Union([Type.Null(), RecordValue])),
    metadata: Type.Optional(Type.Union([Type.Null(), LiveWidgetMetadataResult])),
  }, { additionalProperties: false, minProperties: 2 }),
  result: LiveWidgetResult,
})

const liveWidgetResizeAction = defineActionContract({
  name: "liveWidget.resize",
  kind: "mutation",
  description: "Resize a LiveWidget. Supply at least one of width or height. Omitted dimensions stay intact.",
  params: Type.Object({
    boardId: BoardIdParam,
    liveWidgetId: LiveWidgetIdParam,
    ...WidgetSizeFields,
  }, { additionalProperties: false, minProperties: 3 }),
  result: LiveWidgetResult,
})

const liveWidgetSetLayoutsAction = defineActionContract({
  name: "liveWidget.setLayouts",
  kind: "mutation",
  description: "Set the complete Widget order in a Board. Omit width or height to keep its current value.",
  params: strictObject({
    boardId: BoardIdParam,
    liveWidgets: Type.Array(strictObject({
      liveWidgetId: LiveWidgetIdParam,
      ...WidgetSizeFields,
    })),
  }),
  result: Type.Array(LiveWidgetResult),
})

const liveWidgetGetAction = defineActionContract({
  name: "liveWidget.get",
  kind: "query",
  description: "Get one configured LiveWidget. Includes its Board ID and overrides.",
  params: LiveWidgetIdInput,
  result: LiveWidgetResult,
})

const liveCardMoveAction = defineActionContract({
  name: "liveCard.move",
  kind: "mutation",
  description: "Move an existing LiveCard to a Board. Returns the moved LiveCard.",
  params: strictObject({
    targetBoardId: TargetBoardIdParam,
    cardId: CardIdParam,
  }),
  result: LiveCardResult,
})

const liveCardCreateAction = defineActionContract({
  name: "liveCard.create",
  kind: "mutation",
  description: "Create a configured LiveCard in one Board. Use params and metadata for overrides. Use defaultMetadata for Feed defaults from Radar or OPML. Returns the created LiveCard.",
  params: strictObject({
    boardId: BoardIdParam,
    ...LiveCardCreationParams.properties,
  }),
  result: LiveCardResult,
})

const liveCardConfigureAction = defineActionContract({
  name: "liveCard.configure",
  kind: "mutation",
  description: "Update a LiveCard. Supply at least one of params, metadata or browserConnectionId. Use null to reset an override.",
  params: Type.Object({
    cardId: CardIdParam,
    browserConnectionId: BrowserConnectionOverride,
    params: Type.Optional(Type.Union([Type.Null(), RecordValue])),
    metadata: Type.Optional(Type.Union([Type.Null(), LiveCardMetadataSchema])),
  }, { additionalProperties: false, minProperties: 2 }),
  result: LiveCardResult,
})

const liveCardDeleteAction = defineActionContract({
  name: "liveCard.delete",
  kind: "mutation",
  description: "Delete a LiveCard from its Board.",
  params: CardIdInput,
  result: EmptyObject,
})

const sourceListAction = defineActionContract({
  name: "source.list",
  kind: "query",
  description: "List Sources with their available Feeds.",
  params: EmptyObject,
  result: sourceListSchema,
})

const sourceGetAction = defineActionContract({
  name: "source.get",
  kind: "query",
  description: "Get one Source with its available Feeds.",
  params: strictObject({ sourceId: SourceIdParam }),
  result: sourceDescriptorSchema,
})

const feedListAction = defineActionContract({
  name: "feed.list",
  kind: "query",
  description: "List Feeds available for creating or resolving LiveCards.",
  params: EmptyObject,
  result: feedListSchema,
})

const feedGetAction = defineActionContract({
  name: "feed.get",
  kind: "query",
  description: "Get one available Feed descriptor. Supply params for RSS to include the subscription's matching extension rule.",
  params: strictObject({ feedId: FeedIdParam, params: Type.Optional(RecordValue) }),
  result: feedDescriptorSchema,
})

const boardListAction = defineActionContract({
  name: "board.list",
  kind: "query",
  description: "List Boards.",
  params: EmptyObject,
  result: Type.Array(BoardResult),
})

const boardGetAction = defineActionContract({
  name: "board.get",
  kind: "query",
  description: "Get a Board with ordered entries and resolved LiveCards.",
  params: BoardIdInput,
  result: BoardResult,
})

const liveCardListAction = defineActionContract({
  name: "liveCard.list",
  kind: "query",
  description: "List configured cards in display order with their boardId. Omit boardId for all Boards.",
  params: PlacementFilter,
  result: Type.Array(LiveCardResult),
})

const liveCardGetAction = defineActionContract({
  name: "liveCard.get",
  kind: "query",
  description: "Get one configured LiveCard with its Board ID, defaultMetadata and overrides. Display metadata resolves from overrides, loader metadata, card defaults, then Feed defaults.",
  params: CardIdInput,
  result: LiveCardResult,
})

export const applicationActionContracts = [
  boardCreateAction,
  boardImportOpmlAction,
  boardUpdateAction,
  boardDeleteAction,
  liveCardSetOrderAction,
  liveCardReorderAction,
  liveWidgetReorderAction,
  liveWidgetResizeAction,
  liveWidgetCreateAction,
  liveWidgetDeleteAction,
  liveWidgetMoveAction,
  liveWidgetSetLayoutsAction,
  liveWidgetConfigureAction,
  liveWidgetGetAction,
  liveCardMoveAction,
  liveCardCreateAction,
  liveCardConfigureAction,
  liveCardDeleteAction,
  sourceListAction,
  sourceGetAction,
  feedListAction,
  feedGetAction,
  boardListAction,
  boardGetAction,
  liveCardListAction,
  liveCardGetAction,
  liveWidgetListAction,
] as const
