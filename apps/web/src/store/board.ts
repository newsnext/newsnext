import type { LiveCard, LiveCardPatch } from "../lib/feed"
import { getApplicationBoards } from "@newsnext/application/application/index"
import { actions } from "../lib/actions"
import { applicationState } from "./daemon-state"

export const applicationData = () => applicationState().data
export const boards = () => getApplicationBoards(applicationData())
export const createLiveCard = (input: {
  boardId: string
  browserConnectionId?: string
  metadata?: LiveCard["metadata"]
  patch: LiveCardPatch
  feedId: string
}) => actions.liveCard.create(input)
