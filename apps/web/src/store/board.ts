import { getApplicationBoards } from "@newsnext/application/application/index"
import { applicationState } from "./daemon-state"

export const applicationData = () => applicationState().data
export const boards = () => getApplicationBoards(applicationData())
