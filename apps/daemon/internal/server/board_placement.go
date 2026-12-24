package server

import (
	"errors"
	"slices"
)

type boardLayer uint8

const (
	nowLayer boardLayer = iota
	nextLayer
)

// Card and Widget IDs are unique within their own layer only.
func (layer boardLayer) order(board Board) []string {
	if layer == nextLayer {
		return board.Next.LiveWidgets
	}
	return board.Now.LiveCards
}

func (layer boardLayer) setOrder(data *ApplicationData, boardID string, ids []string) {
	board := data.Boards[boardID]
	if layer == nextLayer {
		board.Next.LiveWidgets = ids
	} else {
		board.Now.LiveCards = ids
	}
	data.Boards[boardID] = board
}

func (layer boardLayer) locate(data ApplicationData, id string) (string, int) {
	for _, boardID := range data.BoardOrder {
		if index := slices.Index(layer.order(data.Boards[boardID]), id); index >= 0 {
			return boardID, index
		}
	}
	return "", -1
}

func (layer boardLayer) detach(data *ApplicationData, id string) error {
	boardID, index := layer.locate(*data, id)
	if index < 0 {
		if layer == nextLayer {
			return errors.New("Widget not found")
		}
		return errors.New("LiveCard not found")
	}
	order := layer.order(data.Boards[boardID])
	layer.setOrder(data, boardID, slices.Delete(order, index, index+1))
	return nil
}

func (layer boardLayer) move(data *ApplicationData, id, boardID string) (any, error) {
	target, err := requireBoard(*data, boardID)
	if err != nil {
		return nil, err
	}
	order := layer.order(target)
	if !slices.Contains(order, id) {
		if err := layer.detach(data, id); err != nil {
			return nil, err
		}
		layer.setOrder(data, boardID, append([]string{id}, order...))
	}
	return Object{}, nil
}

func mutateLayerPlacement(data *ApplicationData, name string, input Object) (any, error) {
	var layer boardLayer
	var next []string
	var moveKey string
	switch name {
	case "nowLayer.setManualOrder":
		layer, next = nowLayer, stringArray(input["liveCards"])
	case "nextLayer.setManualOrder":
		layer, next = nextLayer, stringArray(input["liveWidgetIds"])
	case "nowLayer.moveCard":
		layer, moveKey = nowLayer, "cardId"
	case "nextLayer.moveWidget":
		layer, moveKey = nextLayer, "liveWidgetId"
	default:
		return nil, unknownMutation(name)
	}
	boardID := text(input["boardId"])
	board, err := requireBoard(*data, boardID)
	if err != nil {
		return nil, err
	}
	current := layer.order(board)
	if moveKey != "" {
		next, err = moveBefore(current, text(input[moveKey]), text(input["beforeId"]))
	} else {
		err = completeOrder(current, next)
	}
	if err != nil {
		return nil, err
	}
	layer.setOrder(data, boardID, next)
	return Object{}, nil
}

func completeOrder(before, after []string) error {
	if len(before) != len(after) {
		return invalid("Order must include every entry")
	}
	remaining := make(map[string]bool, len(before))
	for _, id := range before {
		remaining[id] = true
	}
	for _, id := range after {
		if !remaining[id] {
			return invalid("Order must include every entry once")
		}
		delete(remaining, id)
	}
	return nil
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
