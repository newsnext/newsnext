package server

import "slices"

// The workspace validates each Board and all its nested entities on load
// and before commit. Project only the requested records, detaching their
// nested values before releasing the read lock.
func (w *Workspace) queryAction(name string, input Object) (any, error) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	data := w.state.Data
	switch name {
	case "board.list":
		result := make([]any, len(data.BoardOrder))
		for i, id := range data.BoardOrder {
			result[i] = boardValue(data, id)
		}
		return result, nil
	case "liveCard.list":
		result := make([]any, 0, len(data.LiveCards))
		for _, boardID := range data.BoardOrder {
			for _, id := range data.Boards[boardID].Now.LiveCards {
				result = append(result, cardValue(id, data.LiveCards[id]))
			}
		}
		return result, nil
	case "liveCard.get":
		id := text(input["cardId"])
		card, ok := data.LiveCards[id]
		if !ok {
			return nil, fail("LIVE_CARD_FAILED", "LiveCard is unavailable")
		}
		return cardValue(id, card), nil
	case "liveWidget.list":
		result := make([]any, 0, len(data.LiveWidgets))
		for _, boardID := range data.BoardOrder {
			for _, id := range data.Boards[boardID].Next.LiveWidgets {
				result = append(result, widgetValue(boardID, id, data.LiveWidgets[id]))
			}
		}
		return result, nil
	case "liveWidget.get":
		id := text(input["liveWidgetId"])
		boardID, _ := nextLayer.locate(data, id)
		if boardID == "" {
			return nil, invalid("Widget is unavailable")
		}
		return widgetValue(boardID, id, data.LiveWidgets[id]), nil
	}
	boardID := text(input["boardId"])
	board, err := requireBoard(data, boardID)
	if err != nil {
		return nil, err
	}
	switch name {
	case "board.get":
		return boardValue(data, boardID), nil
	case "board.listLiveCards":
		return boardCards(data, board), nil
	case "board.listLiveWidgets":
		return boardWidgets(data, board.Next.LiveWidgets, ""), nil
	case "nowLayer.getLiveCards":
		return nowCards(data, boardID), nil
	}
	return nil, fail("ACTION_NOT_AVAILABLE", "Unknown workspace query")
}

func nowCards(data ApplicationData, boardID string) []any {
	ids := data.Boards[boardID].Now.LiveCards
	result := make([]any, len(ids))
	for i, id := range ids {
		result[i] = Object{"boardId": boardID, "cardId": id, "feedId": data.LiveCards[id].FeedID}
	}
	return result
}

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
		if id := text(general["defaultBoardId"]); id != "" && len(state.Data.BoardOrder) > 0 {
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
		return nowCards(state.Data, boardID), nil
	case "nextLayer.setManualOrder", "liveWidget.setLayouts":
		return boardWidgets(state.Data, state.Data.Boards[boardID].Next.LiveWidgets, boardID), nil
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
