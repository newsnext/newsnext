export type BoardItemKind = "card" | "widget"

export interface BoardItemTarget<Kind extends BoardItemKind = BoardItemKind> {
  kind: Kind
  boardId: string
  id: string
}
