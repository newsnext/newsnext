package server

import (
	"errors"
	"maps"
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
		card := Card{BrowserConnectionID: text(input["browserConnectionId"]), HistoryScopeID: "daemon", FeedID: feedID, Source: source, Patch: clone(object(input["patch"])), CreatedAt: now()}
		// The initial binding separates accounts. Later transport changes retain this history.
		if card.BrowserConnectionID != "" {
			card.HistoryScopeID = "browser:" + card.BrowserConnectionID
		}
		if metadata, ok := input["metadata"]; ok {
			card.Metadata = clone(object(metadata))
		}
		data.LiveCards[cardID] = card
		board.Now.LiveCards = append([]string{cardID}, board.Now.LiveCards...)
		data.Boards[boardID] = board
		return Object{"cardId": cardID}, nil
	case "liveCard.move":
		return nowLayer.move(data, cardID, boardID)
	case "liveCard.delete":
		if err := nowLayer.detach(data, cardID); err != nil {
			return nil, err
		}
		delete(data.LiveCards, cardID)
	case "liveCard.configure", "liveCard.resetMetadata", "liveCard.resetParams":
		card, ok := data.LiveCards[cardID]
		if !ok {
			return nil, errors.New("LiveCard not found")
		}
		if name == "liveCard.resetMetadata" {
			card.Patch["metadata"] = Object{}
		} else if name == "liveCard.resetParams" {
			if len(object(card.Patch["params"])) > 0 {
				card.Metadata = nil
			}
			card.Patch["params"] = Object{}
		} else {
			if browser, ok := input["browserConnectionId"]; ok {
				card.BrowserConnectionID = text(browser)
			}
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
				card.Metadata = nil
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
		widgetID = id()
		widget := Widget{BrowserConnectionID: text(input["browserConnectionId"]), CreatedAt: now(), WidgetID: text(input["widgetId"])}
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
		return nextLayer.move(data, widgetID, boardID)
	case "liveWidget.delete":
		if err := nextLayer.detach(data, widgetID); err != nil {
			return nil, err
		}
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
			if browser, ok := input["browserConnectionId"]; ok {
				widget.BrowserConnectionID = text(browser)
			}
			patch := object(input["patch"])
			for _, key := range []string{"metadata", "params"} {
				value, ok := patch[key]
				if !ok {
					continue
				}
				if value == nil {
					delete(widget.Patch, key)
					continue
				}
				fields := object(widget.Patch[key])
				maps.Copy(fields, object(value))
				widget.Patch[key] = fields
				if key == "params" {
					maps.DeleteFunc(fields, func(_ string, setting any) bool { return setting == nil })
				} else if title, ok := fields["title"].(string); ok {
					if title = strings.TrimSpace(title); title == "" {
						delete(fields, "title")
					} else {
						fields["title"] = title
					}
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
		entries := array(input["liveWidgets"])
		order := make([]string, len(entries))
		for i, entry := range entries {
			order[i] = text(object(entry)["liveWidgetId"])
		}
		// A complete permutation proves membership for every layout before any writes.
		if err := completeOrder(board.Next.LiveWidgets, order); err != nil {
			return nil, err
		}
		board.Next.LiveWidgets = order
		data.Boards[boardID] = board
		for i, id := range order {
			entry := object(entries[i])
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
