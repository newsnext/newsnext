import type { ApplicationData } from "@newsnext/sdk/models"
import { createEmptyApplicationData } from "@newsnext/application/application/index"

export function createApplicationDataFixture({ boardId = "board", createdAt = 1 }: { boardId?: string, createdAt?: number } = {}): ApplicationData {
  return {
    ...createEmptyApplicationData(),
    boardOrder: [boardId],
    boards: {
      [boardId]: {
        color: "red",
        createdAt,
        layer: "now",
        name: "My Board",
        nowLayer: { liveCards: [] },
        nextLayer: { liveWidgets: [] },
      },
    },
  }
}
