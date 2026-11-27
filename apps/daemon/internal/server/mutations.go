package server

import (
	"errors"
	"slices"
	"strings"

	"github.com/MoeForge/moego/json"
)

func mutateData(data *ApplicationData, name string, input Object, feeds map[string]Object) (any, error) {
	namespace, _, _ := strings.Cut(name, ".")
	switch namespace {
	case "board":
		return mutateBoardData(data, name, input, feeds)
	case "nowLayer", "nextLayer":
		return mutateLayerPlacement(data, name, input)
	case "liveCard":
		return mutateCardData(data, name, input, feeds)
	case "liveWidget":
		return mutateWidgetData(data, name, input)
	}
	if name != "application.replace" {
		return nil, unknownMutation(name)
	}
	b, _ := json.Marshal(input)
	var next ApplicationData
	if err := json.Unmarshal(b, &next); err != nil {
		return nil, err
	}
	if err := validateData(next); err != nil {
		return nil, err
	}
	*data = next
	return next, nil
}

func unknownMutation(name string) error {
	return fail("ACTION_NOT_AVAILABLE", "Unknown mutation '"+name+"'")
}

func mutateBoardData(data *ApplicationData, name string, input Object, feeds map[string]Object) (any, error) {
	boardID := text(input["boardId"])
	switch name {
	case "board.create", "board.update":
		var board Board
		if name == "board.create" {
			boardID = id()
			board = Board{Color: "red", CreatedAt: now(), Layer: "now"}
			board.Now.LiveCards, board.Next.LiveWidgets = []string{}, []string{}
		} else {
			var err error
			board, err = requireBoard(*data, boardID)
			if err != nil {
				return nil, err
			}
			if len(input) < 2 {
				return nil, invalid("Board update requires a change")
			}
		}
		if value, ok := input["name"]; ok {
			board.Name = strings.TrimSpace(text(value))
		}
		if board.Name == "" {
			return nil, invalid("Board name is required")
		}
		if value, ok := input["color"]; ok {
			board.Color = text(value)
		}
		if value, ok := input["layer"]; ok {
			board.Layer = text(value)
		}
		if value, ok := input["autoCollection"]; ok {
			var config BoardAutoCollection
			if err := decodeStrict(raw(value), &config); err != nil {
				return nil, err
			}
			board.AutoCollection = &config
		}
		data.Boards[boardID] = board
		if name == "board.create" {
			data.BoardOrder = append(data.BoardOrder, boardID)
			cards := array(input["liveCards"])
			for index := len(cards) - 1; index >= 0; index-- {
				card := clone(object(cards[index]))
				card["boardId"] = boardID
				if _, err := mutateCardData(data, "liveCard.create", card, feeds); err != nil {
					return nil, err
				}
			}
			return Object{"boardId": boardID}, nil
		}
	case "board.delete":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		if len(data.BoardOrder) == 1 {
			return nil, invalid("NewsNext must keep at least one Board")
		}
		if boolean(input["deleteLiveCards"]) {
			for _, id := range board.Now.LiveCards {
				delete(data.LiveCards, id)
			}
			for _, id := range board.Next.LiveWidgets {
				delete(data.LiveWidgets, id)
			}
		} else {
			targetID := text(input["targetBoardId"])
			if targetID == boardID {
				return nil, invalid("Transfer target must differ from the deleted Board")
			}
			target, err := requireBoard(*data, targetID)
			if err != nil {
				return nil, err
			}
			target.Now.LiveCards = append(board.Now.LiveCards, target.Now.LiveCards...)
			target.Next.LiveWidgets = append(board.Next.LiveWidgets, target.Next.LiveWidgets...)
			data.Boards[targetID] = target
		}
		delete(data.Boards, boardID)
		data.BoardOrder = slices.DeleteFunc(data.BoardOrder, func(id string) bool { return id == boardID })
	default:
		return nil, unknownMutation(name)
	}
	return Object{}, nil
}

func mutateLayerPlacement(data *ApplicationData, name string, input Object) (any, error) {
	boardID, cardID, widgetID := text(input["boardId"]), text(input["cardId"]), text(input["liveWidgetId"])
	switch name {
	case "nowLayer.setManualOrder", "nextLayer.setManualOrder":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		if name == "nowLayer.setManualOrder" {
			order := stringArray(input["liveCards"])
			if err := completeOrder(board.Now.LiveCards, order); err != nil {
				return nil, err
			}
			board.Now.LiveCards = order
		} else {
			order := stringArray(input["liveWidgetIds"])
			if err := completeOrder(board.Next.LiveWidgets, order); err != nil {
				return nil, err
			}
			board.Next.LiveWidgets = order
		}
		data.Boards[boardID] = board
	case "nowLayer.moveCard", "nextLayer.moveWidget":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		if name == "nowLayer.moveCard" {
			board.Now.LiveCards, err = moveBefore(board.Now.LiveCards, cardID, text(input["beforeId"]))
		} else {
			board.Next.LiveWidgets, err = moveBefore(board.Next.LiveWidgets, widgetID, text(input["beforeId"]))
		}
		if err != nil {
			return nil, err
		}
		data.Boards[boardID] = board
	default:
		return nil, unknownMutation(name)
	}
	return Object{}, nil
}

func mutateCardData(data *ApplicationData, name string, input Object, feeds map[string]Object) (any, error) {
	boardID, cardID := text(input["boardId"]), text(input["cardId"])
	switch name {
	case "liveCard.create":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		feedID := text(input["feedId"])
		feed, ok := feeds[feedID]
		if !ok {
			return nil, errors.New("Unknown Feed '" + feedID + "'")
		}
		cardID = id()
		source := clone(object(feed["source"]))
		// The Feed retains its execution base URL. Cards persist only display identity.
		delete(source, "baseUrl")
		card := Card{HistoryScopeID: "daemon", FeedID: feedID, Source: source, Patch: clone(object(input["patch"])), CreatedAt: now()}
		if metadata, ok := input["initialMetadata"]; ok {
			card.InitialMetadata = clone(object(metadata))
		}
		data.LiveCards[cardID] = card
		board.Now.LiveCards = append([]string{cardID}, board.Now.LiveCards...)
		data.Boards[boardID] = board
		return Object{"cardId": cardID}, nil
	case "liveCard.move":
		target, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		sourceID := findCardBoard(*data, cardID)
		if sourceID == "" {
			return nil, errors.New("LiveCard not found")
		}
		if sourceID == boardID {
			return Object{}, nil
		}
		source := data.Boards[sourceID]
		source.Now.LiveCards = slices.DeleteFunc(source.Now.LiveCards, func(id string) bool { return id == cardID })
		data.Boards[sourceID] = source
		target.Now.LiveCards = append([]string{cardID}, target.Now.LiveCards...)
		data.Boards[boardID] = target
		removeCardScopes(data, cardID)
	case "liveCard.delete":
		sourceID := findCardBoard(*data, cardID)
		if sourceID == "" {
			return nil, errors.New("LiveCard not found")
		}
		source := data.Boards[sourceID]
		source.Now.LiveCards = slices.DeleteFunc(source.Now.LiveCards, func(id string) bool { return id == cardID })
		data.Boards[sourceID] = source
		delete(data.LiveCards, cardID)
		removeCardScopes(data, cardID)
	case "liveCard.configure", "liveCard.resetMetadata", "liveCard.resetParams":
		card, ok := data.LiveCards[cardID]
		if !ok {
			return nil, errors.New("LiveCard not found")
		}
		if name == "liveCard.resetMetadata" {
			card.Patch["metadata"] = Object{}
		} else if name == "liveCard.resetParams" {
			if len(object(card.Patch["params"])) > 0 {
				card.InitialMetadata = nil
			}
			card.Patch["params"] = Object{}
		} else {
			before := canonical(object(card.Patch["params"]))
			patch := object(input["patch"])
			next := Object{}
			for _, key := range []string{"params", "metadata"} {
				if card.Patch[key] != nil || patch[key] != nil {
					merged := Object{}
					for _, values := range []Object{object(card.Patch[key]), object(patch[key])} {
						for name, value := range values {
							if key != "params" || value != nil {
								merged[name] = value
							}
						}
					}
					next[key] = merged
				}
			}
			card.Patch = next

			if canonical(object(card.Patch["params"])) != before {
				card.InitialMetadata = nil
			}
		}
		data.LiveCards[cardID] = card
	default:
		return nil, unknownMutation(name)
	}
	return Object{}, nil
}

func mutateWidgetData(data *ApplicationData, name string, input Object) (any, error) {
	boardID, widgetID := text(input["boardId"]), text(input["liveWidgetId"])
	switch name {
	case "liveWidget.create":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		scope := clone(object(input["dataScope"]))
		if err := validateWidgetScope(board, scope); err != nil {
			return nil, err
		}
		widgetID = id()
		widget := Widget{DataScope: scope, WidgetID: text(input["widgetId"])}
		size := object(input["size"])
		widget.Layout.Width = int(number(size["width"]))
		widget.Layout.Height = int(number(size["height"]))
		if widget.Layout.Width == 0 {
			widget.Layout.Width = 2
		}
		if widget.Layout.Height == 0 {
			widget.Layout.Height = 2
		}
		data.LiveWidgets[widgetID] = widget
		board.Next.LiveWidgets = append([]string{widgetID}, board.Next.LiveWidgets...)
		data.Boards[boardID] = board
		return Object{"liveWidgetId": widgetID}, nil
	case "liveWidget.move":
		target, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		sourceID := findWidgetBoard(*data, widgetID)
		if sourceID == "" {
			return nil, errors.New("Widget not found")
		}
		if sourceID == boardID {
			return Object{}, nil
		}
		source := data.Boards[sourceID]
		source.Next.LiveWidgets = slices.DeleteFunc(source.Next.LiveWidgets, func(id string) bool { return id == widgetID })
		data.Boards[sourceID] = source
		target.Next.LiveWidgets = append([]string{widgetID}, target.Next.LiveWidgets...)
		data.Boards[boardID] = target
		widget := data.LiveWidgets[widgetID]
		if widget.DataScope["type"] == "cards" {
			ids := stringArray(widget.DataScope["cardIds"])
			widget.DataScope["cardIds"] = slices.DeleteFunc(ids, func(id string) bool { return !slices.Contains(target.Now.LiveCards, id) })
			data.LiveWidgets[widgetID] = widget
		}
	case "liveWidget.delete":
		sourceID := findWidgetBoard(*data, widgetID)
		if sourceID == "" {
			return nil, errors.New("Widget not found")
		}
		source := data.Boards[sourceID]
		source.Next.LiveWidgets = slices.DeleteFunc(source.Next.LiveWidgets, func(id string) bool { return id == widgetID })
		data.Boards[sourceID] = source
		delete(data.LiveWidgets, widgetID)
	case "liveWidget.configure", "liveWidget.resetMetadata", "liveWidget.resetParams":
		widget, ok := data.LiveWidgets[widgetID]
		if !ok {
			return nil, errors.New("Widget not found")
		}
		if widget.Patch == nil {
			widget.Patch = Object{}
		}
		if name == "liveWidget.resetMetadata" {
			widget.Patch["metadata"] = Object{}
		} else if name == "liveWidget.resetParams" {
			widget.Patch["params"] = Object{}
		} else {
			patch := object(input["patch"])
			for _, key := range []string{"metadata", "params"} {
				if value, ok := patch[key]; ok {
					if value == nil {
						delete(widget.Patch, key)
					} else {
						widget.Patch[key] = merge(object(widget.Patch[key]), object(value))
						if key == "metadata" {
							metadata := object(widget.Patch[key])
							if title, ok := metadata["title"].(string); ok {
								title = strings.TrimSpace(title)
								if title == "" {
									delete(metadata, "title")
								} else {
									metadata["title"] = title
								}
							}
						}
					}
				}
			}
			if scope, ok := patch["dataScope"]; ok {
				widget.DataScope = object(scope)
				if scope == nil {
					widget.DataScope = Object{"type": "board"}
				}
			}
		}
		data.LiveWidgets[widgetID] = widget
	case "liveWidget.resize":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		if !slices.Contains(board.Next.LiveWidgets, widgetID) {
			return nil, invalid("Widget is no longer in this Board")
		}
		widget := data.LiveWidgets[widgetID]
		if width, ok := input["width"]; ok {
			widget.Layout.Width = int(number(width))
		}
		if height, ok := input["height"]; ok {
			widget.Layout.Height = int(number(height))
		}
		data.LiveWidgets[widgetID] = widget
	case "liveWidget.setLayouts":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		order := []string{}
		for _, entry := range array(input["liveWidgets"]) {
			order = append(order, text(object(entry)["liveWidgetId"]))
		}
		if err := completeOrder(board.Next.LiveWidgets, order); err != nil {
			return nil, err
		}
		board.Next.LiveWidgets = order
		data.Boards[boardID] = board
		for _, layout := range array(input["liveWidgets"]) {
			entry := object(layout)
			id := text(entry["liveWidgetId"])
			if findWidgetBoard(*data, id) != boardID {
				return nil, invalid("Widget is not in this Board")
			}
			widget := data.LiveWidgets[id]
			widget.Layout.Width = int(number(entry["width"]))
			widget.Layout.Height = int(number(entry["height"]))
			data.LiveWidgets[id] = widget
		}
	default:
		return nil, unknownMutation(name)
	}
	return Object{}, nil
}

// Resolve the anchor against this transaction's Board. Validate both IDs before
// changing the slice so a stale drag cannot remove or resurrect a placement.
func moveBefore(order []string, itemID, beforeID string) ([]string, error) {
	from := slices.Index(order, itemID)
	if from < 0 {
		return nil, invalid("Dragged item is no longer in this Board")
	}
	to := len(order)
	if beforeID != "" {
		to = slices.Index(order, beforeID)
		if to < 0 {
			return nil, invalid("Drop target is no longer in this Board")
		}
	}
	if from < to {
		to--
	}
	if from == to {
		return order, nil
	}
	return slices.Insert(slices.Delete(order, from, from+1), to, itemID), nil
}

func removeCardScopes(data *ApplicationData, cardID string) {
	for id, widget := range data.LiveWidgets {
		if widget.DataScope["type"] == "cards" {
			ids := stringArray(widget.DataScope["cardIds"])
			widget.DataScope["cardIds"] = slices.DeleteFunc(ids, func(id string) bool { return id == cardID })
			data.LiveWidgets[id] = widget
		}
	}
}
