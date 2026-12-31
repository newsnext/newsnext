package server

import "slices"

var (
	errLiveCardNotFound   = fail("LIVE_CARD_NOT_FOUND", "LiveCard not found")
	errLiveWidgetNotFound = fail("LIVE_WIDGET_NOT_FOUND", "LiveWidget not found")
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
			return errLiveWidgetNotFound
		}
		return errLiveCardNotFound
	}
	order := layer.order(data.Boards[boardID])
	layer.setOrder(data, boardID, slices.Delete(order, index, index+1))
	return nil
}

func (layer boardLayer) move(data *ApplicationData, id, boardID string) error {
	target, err := requireBoard(*data, boardID)
	if err != nil {
		return err
	}
	order := layer.order(target)
	if !slices.Contains(order, id) {
		if err := layer.detach(data, id); err != nil {
			return err
		}
		layer.setOrder(data, boardID, append([]string{id}, order...))
	}
	return nil
}

func (layer boardLayer) reorder(data *ApplicationData, boardID, id, beforeID string) (any, error) {
	board, err := requireBoard(*data, boardID)
	if err != nil {
		return nil, err
	}
	order, err := moveBefore(layer.order(board), id, beforeID)
	if err != nil {
		return nil, err
	}
	layer.setOrder(data, boardID, order)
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
