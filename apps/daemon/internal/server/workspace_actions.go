package server

import "slices"

func applyWorkspaceAction(state *State, name string, input Object, feeds map[string]Object) (any, error) {
	boardID, cardID, widgetID := text(input["boardId"]), text(input["cardId"]), text(input["liveWidgetId"])
	result, err := mutateData(&state.Data, name, input, feeds)
	if err != nil {
		return nil, err
	}
	general := object(state.Settings["general"])
	if name == "liveCard.delete" || name == "board.delete" || name == "application.replace" {
		general["blockRules"] = slices.DeleteFunc(array(general["blockRules"]), func(entry any) bool {
			rule := object(entry)
			_, exists := state.Data.LiveCards[text(rule["target"])]
			return rule["scope"] == "liveCard" && !exists
		})
	}
	if name == "board.delete" && general["defaultBoardId"] == boardID {
		target := text(input["targetBoardId"])
		if target == "" {
			target = state.Data.BoardOrder[0]
		}
		general["defaultBoardId"] = target
	}
	if name == "application.replace" {
		if id := text(general["defaultBoardId"]); id != "" {
			if _, ok := state.Data.Boards[id]; !ok {
				general["defaultBoardId"] = state.Data.BoardOrder[0]
			}
		}
		return state.Data, nil
	}
	switch name {
	case "board.create":
		id := text(object(result)["boardId"])
		return Object{"boardId": id, "board": boardValue(state.Data, id)}, nil
	case "board.update":
		return boardValue(state.Data, boardID), nil
	case "liveCard.create":
		id := text(object(result)["cardId"])
		return Object{"cardId": id, "liveCard": cardValue(id, state.Data.LiveCards[id])}, nil
	case "liveWidget.create":
		id := text(object(result)["liveWidgetId"])
		return Object{"liveWidgetId": id, "liveWidget": widgetValue(boardID, id, state.Data.LiveWidgets[id])}, nil
	case "nowLayer.setManualOrder":
		result := []any{}
		for _, id := range state.Data.Boards[boardID].Now.LiveCards {
			result = append(result, Object{"boardId": boardID, "cardId": id, "feedId": state.Data.LiveCards[id].FeedID})
		}
		return result, nil
	case "nextLayer.setManualOrder", "liveWidget.setLayouts":
		result := []any{}
		for _, id := range state.Data.Boards[boardID].Next.LiveWidgets {
			result = append(result, widgetValue(boardID, id, state.Data.LiveWidgets[id]))
		}
		return result, nil
	case "liveCard.move", "liveCard.configure", "liveCard.resetMetadata", "liveCard.resetParams":
		return cardValue(cardID, state.Data.LiveCards[cardID]), nil
	case "liveWidget.move", "liveWidget.resize":
		return widgetValue(boardID, widgetID, state.Data.LiveWidgets[widgetID]), nil
	case "liveWidget.configure", "liveWidget.resetMetadata", "liveWidget.resetParams":
		owner, _ := nextLayer.locate(state.Data, widgetID)
		return widgetValue(owner, widgetID, state.Data.LiveWidgets[widgetID]), nil
	}
	return Object{}, nil
}
