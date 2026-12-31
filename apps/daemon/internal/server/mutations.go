package server

import (
	"errors"
	"maps"
	"slices"
	"strings"
)

func mutateData(data *ApplicationData, name string, input Object, feeds map[string]Object) (any, error) {
	namespace, _, _ := strings.Cut(name, ".")
	switch namespace {
	case "board":
		return mutateBoardData(data, name, input, feeds)
	case "liveCard":
		return mutateCardData(data, name, input, feeds)
	case "liveWidget":
		return mutateWidgetData(data, name, input)
	}
	return nil, unknownMutation(name)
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
			board.Next.LiveWidgets = []string{}
		} else {
			var err error
			board, err = requireBoard(*data, boardID)
			if err != nil {
				return nil, err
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
		if name == "board.create" {
			cards := array(input["liveCards"])
			board.Now.LiveCards = make([]string, len(cards))
			for i, card := range cards {
				cardID, err := insertCard(data, object(card), feeds)
				if err != nil {
					return nil, err
				}
				board.Now.LiveCards[i] = cardID
			}
			data.BoardOrder = append(data.BoardOrder, boardID)
		}
		data.Boards[boardID] = board
		return boardValue(*data, boardID), nil
	case "board.delete":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		if len(data.BoardOrder) == 1 {
			return nil, invalid("NewsNext must keep at least one Board")
		}
		if boolean(input["deleteContents"]) {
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

// Assign the Board order separately so batch creation builds the slice once.
func insertCard(data *ApplicationData, input Object, feeds map[string]Object) (string, error) {
	feedID := text(input["feedId"])
	feed, ok := feeds[feedID]
	if !ok {
		return "", errors.New("Unknown Feed '" + feedID + "'")
	}
	cardID := id()
	source := clone(object(feed["source"]))
	// The Feed retains its execution base URL. Cards persist only display identity.
	delete(source, "baseUrl")
	card := Card{HistoryScopeID: "daemon", FeedID: feedID, Source: source, Patch: Object{}, CreatedAt: now()}
	configurePlacement(&card.BrowserConnectionID, &card.Patch, input)
	// The initial binding separates accounts. Later transport changes retain this history.
	if card.BrowserConnectionID != "" {
		card.HistoryScopeID = "browser:" + card.BrowserConnectionID
	}
	if metadata, ok := input["defaultMetadata"]; ok {
		card.Metadata = clone(object(metadata))
	}
	data.LiveCards[cardID] = card
	return cardID, nil
}

func mutateCardData(data *ApplicationData, name string, input Object, feeds map[string]Object) (any, error) {
	boardID, cardID := text(input["boardId"]), text(input["cardId"])
	switch name {
	case "liveCard.create":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		cardID, err := insertCard(data, input, feeds)
		if err != nil {
			return nil, err
		}
		board.Now.LiveCards = append([]string{cardID}, board.Now.LiveCards...)
		data.Boards[boardID] = board
		return cardValue(boardID, cardID, data.LiveCards[cardID]), nil
	case "liveCard.setOrder":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		next := stringArray(input["cardIds"])
		if err := completeOrder(board.Now.LiveCards, next); err != nil {
			return nil, err
		}
		nowLayer.setOrder(data, boardID, next)
		return boardCards(*data, boardID), nil
	case "liveCard.reorder":
		return nowLayer.reorder(data, boardID, cardID, text(input["beforeId"]))
	case "liveCard.move":
		target := text(input["targetBoardId"])
		if err := nowLayer.move(data, cardID, target); err != nil {
			return nil, err
		}
		return cardValue(target, cardID, data.LiveCards[cardID]), nil
	case "liveCard.delete":
		if err := nowLayer.detach(data, cardID); err != nil {
			return nil, err
		}
		delete(data.LiveCards, cardID)
	case "liveCard.configure":
		card, ok := data.LiveCards[cardID]
		if !ok {
			return nil, errors.New("LiveCard not found")
		}
		before := canonical(object(card.Patch["params"]))
		configurePlacement(&card.BrowserConnectionID, &card.Patch, input)
		if canonical(object(card.Patch["params"])) != before {
			card.Metadata = nil
		}
		data.LiveCards[cardID] = card
		owner, _ := nowLayer.locate(*data, cardID)
		return cardValue(owner, cardID, card), nil
	default:
		return nil, unknownMutation(name)
	}
	return Object{}, nil
}

// An omitted section stays intact. Null clears a section or one parameter.
func configurePlacement(browser *string, patch *Object, input Object) {
	if id, ok := input["browserConnectionId"]; ok {
		*browser = text(id)
	}
	for _, key := range []string{"params", "metadata"} {
		value, ok := input[key]
		if !ok {
			continue
		}
		if value == nil {
			delete(*patch, key)
			continue
		}
		if *patch == nil {
			*patch = Object{}
		}
		fields := object((*patch)[key])
		maps.Copy(fields, object(value))
		if key == "params" {
			maps.DeleteFunc(fields, func(_ string, field any) bool { return field == nil })
		} else if title, ok := fields["title"].(string); ok {
			if title = strings.TrimSpace(title); title == "" {
				delete(fields, "title")
			} else {
				fields["title"] = title
			}
		}
		(*patch)[key] = fields
	}
}

func (w *Widget) resize(input Object) {
	if width, ok := input["width"]; ok {
		w.Layout.Width = int(number(width))
	}
	if height, ok := input["height"]; ok {
		w.Layout.Height = int(number(height))
	}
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
		widget := Widget{CreatedAt: now(), WidgetID: text(input["widgetId"])}
		configurePlacement(&widget.BrowserConnectionID, &widget.Patch, input)
		widget.Layout.Width, widget.Layout.Height = 2, 2
		widget.resize(input)
		data.LiveWidgets[widgetID] = widget
		board.Next.LiveWidgets = append([]string{widgetID}, board.Next.LiveWidgets...)
		data.Boards[boardID] = board
		return widgetValue(boardID, widgetID, widget), nil
	case "liveWidget.reorder":
		return nextLayer.reorder(data, boardID, widgetID, text(input["beforeId"]))
	case "liveWidget.move":
		target := text(input["targetBoardId"])
		if err := nextLayer.move(data, widgetID, target); err != nil {
			return nil, err
		}
		return widgetValue(target, widgetID, data.LiveWidgets[widgetID]), nil
	case "liveWidget.delete":
		if err := nextLayer.detach(data, widgetID); err != nil {
			return nil, err
		}
		delete(data.LiveWidgets, widgetID)
	case "liveWidget.configure":
		widget, ok := data.LiveWidgets[widgetID]
		if !ok {
			return nil, errors.New("Widget not found")
		}
		configurePlacement(&widget.BrowserConnectionID, &widget.Patch, input)
		data.LiveWidgets[widgetID] = widget
		owner, _ := nextLayer.locate(*data, widgetID)
		return widgetValue(owner, widgetID, widget), nil
	case "liveWidget.resize":
		board, err := requireBoard(*data, boardID)
		if err != nil {
			return nil, err
		}
		if !slices.Contains(board.Next.LiveWidgets, widgetID) {
			return nil, invalid("Widget is no longer in this Board")
		}
		widget := data.LiveWidgets[widgetID]
		widget.resize(input)
		data.LiveWidgets[widgetID] = widget
		return widgetValue(boardID, widgetID, widget), nil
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
			widget := data.LiveWidgets[id]
			widget.resize(object(entries[i]))
			data.LiveWidgets[id] = widget
		}
		return boardWidgets(*data, boardID), nil
	default:
		return nil, unknownMutation(name)
	}
	return Object{}, nil
}
