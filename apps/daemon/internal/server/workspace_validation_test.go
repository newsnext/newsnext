package server

import (
	"slices"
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
	missing := clone(data)
	missing.BoardOrder = nil
	if validateData(missing) == nil {
		t.Fatal("accepted workspace with no Board")
	}
	for name, edit := range map[string]func(ApplicationData){
		"card patch shadowing id": func(data ApplicationData) { data.LiveCards["card-0"].Patch["id"] = "other" },
		"widget patch shadowing layout": func(data ApplicationData) {
			widget := data.LiveWidgets["widget-0"]
			widget.Patch = Object{"layout": Object{"height": 1, "width": 3}}
			data.LiveWidgets["widget-0"] = widget
		},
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
			if validateData(current) == nil {
				t.Fatalf("accepted %s during load", name)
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

func BenchmarkWorkspaceEditValidation(b *testing.B) {
	previous := validationWorkspace(250, 25)
	next := clone(previous)
	next.LiveCards["card-0"].Patch["params"] = Object{"topic": "news"}
	b.ReportAllocs()
	for b.Loop() {
		if err := validatePlacements(previous, next, &browserSelection{}); err != nil {
			b.Fatal(err)
		}
	}
}

func TestWorkspaceActionProjections(t *testing.T) {
	data := validationWorkspace(2, 2)
	if err := validateData(data); err != nil {
		t.Fatal(err)
	}
	app := &Server{workspace: &Workspace{state: workspaceFile{State: State{Data: data}}}}
	board := Object{"boardId": data.BoardOrder[0]}
	before := canonical(data)
	for _, query := range []struct {
		name  string
		input Object
	}{
		{"board.list", Object{}}, {"board.get", board}, {"liveCard.list", board}, {"liveWidget.list", board},
		{"liveCard.list", Object{}}, {"liveCard.get", Object{"cardId": "card-1"}},
		{"liveWidget.list", Object{}}, {"liveWidget.get", Object{"liveWidgetId": "widget-1"}},
	} {
		t.Run(query.name, func(t *testing.T) {
			result, err := app.dispatch(t.Context(), query.name, query.input)
			if err != nil {
				t.Fatal(err)
			}
			if err := validateOutput(query.name, jsonValueForSchema(result)); err != nil {
				t.Fatal(err)
			}
			if query.name == "board.list" {
				summary := object(array(result)[0])
				ids := stringArray(summary["cardIds"])
				if summary["nowLayer"] != nil || summary["nextLayer"] != nil || !slices.Equal(ids, data.Boards[data.BoardOrder[0]].Now.LiveCards) || !slices.Equal(stringArray(summary["liveWidgetIds"]), data.Boards[data.BoardOrder[0]].Next.LiveWidgets) {
					t.Fatal(summary)
				}
				clear(summary["cardIds"].([]string))
				clear(summary["liveWidgetIds"].([]string))
			}
			// Consumers may change their result after the workspace lock is released.
			var clearResult func(any)
			clearResult = func(v any) {
				switch value := v.(type) {
				case []any:
					for _, child := range value {
						clearResult(child)
					}
				case Object:
					for _, child := range value {
						clearResult(child)
					}
					clear(value)
				}
			}
			clearResult(result)
			if canonical(data) != before {
				t.Fatal("query result shares mutable values with the workspace")
			}
		})
	}
}

func TestWorkspaceSummaryCards(t *testing.T) {
	data := validationWorkspace(3, 0)
	card := data.LiveCards["card-0"]
	card.CreatedAt, card.BrowserConnectionID = 12, "browser"
	card.Metadata = Object{"title": []any{"Saved"}}
	card.Patch = Object{"params": Object{"topic": "news"}, "metadata": Object{"title": []any{"Local"}}}
	data.LiveCards["card-0"] = card
	w := &Workspace{state: workspaceFile{State: State{Data: data}}}
	before := canonical(data)
	cards := w.readSummaryCards([]string{"card-0", "card-1", "missing"})
	if len(cards) != 2 {
		t.Fatalf("expected two requested cards, got %d", len(cards))
	}
	for _, id := range []string{"card-0", "card-1"} {
		got, want := cards[id], data.LiveCards[id]
		if cardInputKey(got) != cardInputKey(want) || got.HistoryScopeID != want.HistoryScopeID || got.CreatedAt != want.CreatedAt {
			t.Fatalf("summary changed snapshot matching or input key for %s", id)
		}
	}
	object(cards["card-0"].Patch["params"])["topic"] = "changed"
	array(cards["card-0"].Metadata["title"])[0] = "changed"
	if canonical(data) != before {
		t.Fatal("summary shares mutable overrides with the workspace")
	}
}

// Keep the Workspace size fixed while changing the visible subset.
func BenchmarkCardSummaries(b *testing.B) {
	app := sdkCacheServer(b)
	data := validationWorkspace(500, 25)
	app.workspace = &Workspace{state: workspaceFile{State: State{Data: data}}}
	feed := Object{"id": "test:feed", "version": 1, "source": Object{"title": "Test", "color": "red"}, "metadata": Object{"title": []any{"News"}}}
	app.catalog = &catalog{feeds: map[string]Object{"test:feed": feed}}
	ids := data.Boards[data.BoardOrder[0]].Now.LiveCards
	for _, n := range []int{1, 50, 500} {
		b.Run(strconv.Itoa(n), func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				summaries, err := app.cardSummaries(b.Context(), ids[:n])
				if err != nil || len(summaries) != n {
					b.Fatalf("got %d summaries: %v", len(summaries), err)
				}
				if _, err := marshal(summaries); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
