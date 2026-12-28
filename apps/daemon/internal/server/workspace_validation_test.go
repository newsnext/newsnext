package server

import (
	"strconv"
	"testing"
)

func validationWorkspace(cards, widgets int) ApplicationData {
	data := newApplicationData("Reading")
	boardID := data.BoardOrder[0]
	board := data.Boards[boardID]
	for i := range cards {
		id := "card-" + strconv.Itoa(i)
		data.LiveCards[id] = Card{FeedID: "test:feed", HistoryScopeID: "history", Source: Object{"title": "Test", "color": "red"}, Patch: Object{}}
		board.Now.LiveCards = append(board.Now.LiveCards, id)
	}
	for i := range widgets {
		id := "widget-" + strconv.Itoa(i)
		widget := Widget{WidgetID: "test", CreatedAt: 1}
		widget.Layout.Height, widget.Layout.Width = 1, 4
		data.LiveWidgets[id] = widget
		board.Next.LiveWidgets = append(board.Next.LiveWidgets, id)
	}
	data.Boards[boardID] = board
	return data
}

func TestWorkspaceValidationCoversNestedEntities(t *testing.T) {
	data := validationWorkspace(1, 1)
	another := newApplicationData("Another")
	anotherID := another.BoardOrder[0]
	data.BoardOrder = append(data.BoardOrder, anotherID)
	data.Boards[anotherID] = another.Boards[anotherID]
	if err := validateData(data); err != nil {
		t.Fatal(err)
	}
	for name, edit := range map[string]func(ApplicationData){
		"card type patch": func(data ApplicationData) { data.LiveCards["card-0"].Patch["metadata"] = Object{"type": "ranking"} },
		"card type default": func(data ApplicationData) {
			card := data.LiveCards["card-0"]
			card.Metadata = Object{"type": "timeline"}
			data.LiveCards["card-0"] = card
		},
		"invalid card source": func(data ApplicationData) { data.LiveCards["card-0"].Source["color"] = "unknown" },
		"invalid widget layout": func(data ApplicationData) {
			widget := data.LiveWidgets["widget-0"]
			widget.Layout.Width = 0
			data.LiveWidgets["widget-0"] = widget
		},
		"duplicate card placement": func(data ApplicationData) {
			board := data.Boards[anotherID]
			board.Now.LiveCards = append(board.Now.LiveCards, "card-0")
			data.Boards[anotherID] = board
		},
		"invalid board id": func(data ApplicationData) {
			boardID := data.BoardOrder[0]
			data.BoardOrder[0] = ""
			data.Boards[""] = data.Boards[boardID]
			delete(data.Boards, boardID)
		},
	} {
		t.Run(name, func(t *testing.T) {
			current := clone(data)
			edit(current)
			if validateData(current) == nil || validateDataChanges(data, current, nil) == nil {
				t.Fatalf("accepted %s during load or mutation", name)
			}
		})
	}
}

func BenchmarkValidateWorkspace(b *testing.B) {
	data := validationWorkspace(250, 25)
	if err := validateData(data); err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	for b.Loop() {
		if err := validateData(data); err != nil {
			b.Fatal(err)
		}
	}
}
