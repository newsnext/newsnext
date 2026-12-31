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

const BoardFields = {
  id: Identifier,
  name: Identifier,
  color: stringEnum(COLORS),
  layer: stringEnum(["now", "next"] as const),
}

const BoardResult = Type.Unsafe<Board>(strictObject({
  ...BoardFields,
  autoCollection: Type.Optional(BoardAutoCollectionSchema),
  createdAt: Type.Number(),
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
  description: "Create a Board with optional LiveCards in input order.",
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
  description: "Import OPML into a new Board of RSS LiveCards. Duplicate feed URLs are skipped.",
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
  description: "Delete a Board by boardId. Pass targetBoardId to transfer its cards and Widgets or deleteContents: true to remove them all.",
  params: BoardDeleteParams,
  result: EmptyObject,
})

const liveCardSetOrderAction = defineActionContract({
  name: "liveCard.setOrder",
  kind: "mutation",
  description: "Set the manual order of all LiveCards on a Board. Include every card ID once.",
  params: strictObject({
    boardId: BoardIdParam,
    cardIds: Type.Array(CardIdParam, { description: "Every LiveCard in the Board exactly once, in display order." }),
  }),
  result: Type.Array(LiveCardResult),
})

const liveCardReorderAction = defineActionContract({
  name: "liveCard.reorder",
  kind: "mutation",
  description: "Move one LiveCard within a Board. Set beforeId to null to move it to the end.",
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
  description: "Move one LiveWidget within a Board. Set beforeId to null to move it to the end.",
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
  description: "Add a Widget to the start of the Board's Next Layer. Width and height each default to 2.",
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
  description: "Move a LiveWidget to another Board, keeping its settings and size.",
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
  description: "Move a LiveCard to another Board.",
  params: strictObject({
    targetBoardId: TargetBoardIdParam,
    cardId: CardIdParam,
  }),
  result: LiveCardResult,
})

const liveCardCreateAction = defineActionContract({
  name: "liveCard.create",
  kind: "mutation",
  description: "Add a LiveCard with optional params and metadata overrides. Use defaultMetadata for Radar or OPML defaults.",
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
  description: "List Source identities and qualified feedIds. Use source.get for full Feed definitions.",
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
  description: "List Feed IDs, names, versions, Sources and metadata. Use feed.get for parameter schemas and request rules.",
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
  description: "List Boards with ordered cardIds and liveWidgetIds. Use board.get for settings and expanded placements.",
  params: EmptyObject,
  result: Type.Array(strictObject({
    ...BoardFields,
    cardIds: Type.Array(Identifier),
    liveWidgetIds: Type.Array(Identifier),
  })),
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
