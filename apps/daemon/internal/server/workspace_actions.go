package server

import "slices"

// Detach the requested records before releasing the read lock.
func (w *Workspace) queryAction(name string, input Object) (any, error) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	data := w.state.Data
	switch name {
	case "board.list":
		result := make([]any, len(data.BoardOrder))
		for i, id := range data.BoardOrder {
			board := data.Boards[id]
			result[i] = Object{
				"id": id, "name": board.Name, "color": board.Color, "layer": board.Layer,
				"cardIds": slices.Clone(board.Now.LiveCards), "liveWidgetIds": slices.Clone(board.Next.LiveWidgets),
			}
		}
		return result, nil
	case "liveCard.list", "liveWidget.list":
		order := data.BoardOrder
		if id := text(input["boardId"]); id != "" {
			if _, err := requireBoard(data, id); err != nil {
				return nil, err
			}
			order = []string{id}
		}
		result := []any{}
		for _, boardID := range order {
			if name == "liveWidget.list" {
				result = append(result, boardWidgets(data, boardID)...)
			} else {
				result = append(result, boardCards(data, boardID)...)
			}
		}
		return result, nil
	case "liveCard.get":
		id := text(input["cardId"])
		card, ok := data.LiveCards[id]
		if !ok {
			return nil, errLiveCardNotFound
		}
		boardID, _ := nowLayer.locate(data, id)
		return cardValue(boardID, id, card), nil
	case "liveWidget.get":
		id := text(input["liveWidgetId"])
		boardID, _ := nextLayer.locate(data, id)
		if boardID == "" {
			return nil, errLiveWidgetNotFound
		}
		return widgetValue(boardID, id, data.LiveWidgets[id]), nil
	case "board.get":
		boardID := text(input["boardId"])
		if _, err := requireBoard(data, boardID); err != nil {
			return nil, err
		}
		return boardValue(data, boardID), nil
	}
	return nil, fail("ACTION_NOT_AVAILABLE", "Unknown workspace query")
}

func applyWorkspaceAction(state *State, name string, input Object, feeds map[string]Object) (any, error) {
	result, err := mutateData(&state.Data, name, input, feeds)
	if err != nil || (name != "liveCard.delete" && name != "board.delete") {
		return result, err
	}
	general := object(state.Settings["general"])
	general["blockRules"] = slices.DeleteFunc(array(general["blockRules"]), func(entry any) bool {
		rule := object(entry)
		_, exists := state.Data.LiveCards[text(rule["target"])]
		return rule["scope"] == "liveCard" && !exists
	})
	if name == "board.delete" && general["defaultBoardId"] == input["boardId"] {
		target := text(input["targetBoardId"])
		if target == "" {
			target = state.Data.BoardOrder[0]
		}
		general["defaultBoardId"] = target
	}
	return result, nil
}
