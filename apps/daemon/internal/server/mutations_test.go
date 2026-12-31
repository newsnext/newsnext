package server

import (
	"fmt"
	"os"
	"slices"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestApplicationMutations(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile("testdata/application-mutations.json")
	if err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Initial  ApplicationData `json:"initial"`
		Fixtures []struct {
			Name     string          `json:"name"`
			Input    Object          `json:"input"`
			Expected ApplicationData `json:"expected"`
			Invalid  bool            `json:"invalid"`
		} `json:"fixtures"`
	}
	if err := json.Unmarshal(body, &suite); err != nil {
		t.Fatal(err)
	}
	for index, fixture := range suite.Fixtures {
		t.Run(fmt.Sprintf("%s/%d", fixture.Name, index), func(t *testing.T) {
			data := clone(suite.Initial)
			err := validate("rpc."+fixture.Name, fixture.Input)
			if err == nil {
				_, err = mutateData(&data, fixture.Name, fixture.Input, nil)
			}
			if err == nil {
				err = validateData(data)
			}
			if fixture.Invalid {
				if err == nil {
					t.Fatal("Invalid mutation accepted")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if canonical(data) != canonical(fixture.Expected) {
				t.Fatalf("Unexpected application data after mutation\ngot %s\nwant %s", raw(data), raw(fixture.Expected))
			}
		})
	}
}

func TestPlacementIntentsMergeAgainstCurrentBoard(t *testing.T) {
	for _, layer := range []struct{ action, key string }{{"liveCard.reorder", "cardId"}, {"liveWidget.reorder", "liveWidgetId"}} {
		t.Run(layer.action, func(t *testing.T) {
			data := newApplicationData("One")
			boardID := data.BoardOrder[0]
			board := data.Boards[boardID]
			initial := []string{"a", "b", "c", "d"}
			board.Now.LiveCards, board.Next.LiveWidgets = slices.Clone(initial), slices.Clone(initial)
			data.Boards[boardID] = board
			order := func() []string {
				if layer.key == "cardId" {
					return data.Boards[boardID].Now.LiveCards
				}
				return data.Boards[boardID].Next.LiveWidgets
			}
			move := func(item string, before any) error {
				_, err := mutateData(&data, layer.action, Object{"boardId": boardID, layer.key: item, "beforeId": before}, nil)
				return err
			}
			// Two windows acted on the original order; neither move replaces the other.
			for _, intent := range [][2]string{{"b", "a"}, {"d", "c"}, {"d", "c"}} {
				if err := move(intent[0], intent[1]); err != nil {
					t.Fatal(err)
				}
			}
			if want := []string{"b", "a", "d", "c"}; !slices.Equal(order(), want) {
				t.Fatalf("merged order: %v", order())
			}
			if err := move("b", nil); err != nil {
				t.Fatal(err)
			}
			// The anchor has moved since drag start. Honor its current position.
			if err := move("d", "b"); err != nil {
				t.Fatal(err)
			}
			want := []string{"a", "c", "d", "b"}
			if !slices.Equal(order(), want) {
				t.Fatalf("moved anchor: %v", order())
			}
			for _, intent := range [][2]string{{"a", "gone"}, {"gone", "b"}} {
				if move(intent[0], intent[1]) == nil || !slices.Equal(order(), want) {
					t.Fatalf("accepted stale move %v: %v", intent, order())
				}
			}
			if err := move("d", "d"); err != nil || !slices.Equal(order(), want) {
				t.Fatalf("self move: %v, %v", order(), err)
			}
		})
	}
}

func TestBoardItemPlacement(t *testing.T) {
	for _, item := range []struct{ action, key, missing string }{
		{"liveCard", "cardId", "LiveCard not found"},
		{"liveWidget", "liveWidgetId", "LiveWidget not found"},
	} {
		t.Run(item.action, func(t *testing.T) {
			data := newApplicationData("Source")
			source := data.BoardOrder[0]
			data.BoardOrder = append(data.BoardOrder, "target")
			for boardID, ids := range map[string][]string{source: {"first", "shared", "last"}, "target": {"existing"}} {
				board := data.Boards[boardID]
				board.Now.LiveCards, board.Next.LiveWidgets = slices.Clone(ids), slices.Clone(ids)
				data.Boards[boardID] = board
				for _, id := range ids {
					data.LiveCards[id] = Card{FeedID: "test:feed"}
					data.LiveWidgets[id] = Widget{WidgetID: "test"}
				}
			}
			run := func(action, boardID, wantError string) {
				t.Helper()
				input := Object{item.key: "shared"}
				if boardID != "" {
					input["targetBoardId"] = boardID
				}
				before := canonical(data)
				_, err := mutateData(&data, item.action+"."+action, input, nil)
				if wantError == "" {
					if err != nil {
						t.Fatal(err)
					}
				} else if err == nil || err.Error() != wantError || before != canonical(data) {
					t.Fatalf("%s: expected %q and unchanged data, got %v, %s", action, wantError, err, raw(data))
				}
			}
			initial := clone(data)
			run("move", source, "")
			if canonical(data) != canonical(initial) {
				t.Fatal("moving to the current Board changed the order")
			}
			run("move", "gone", "Board 'gone' not found")
			run("move", "target", "")
			from, to := initial.Boards[source], initial.Boards["target"]
			if item.key == "cardId" {
				from.Now.LiveCards, to.Now.LiveCards = []string{"first", "last"}, []string{"shared", "existing"}
			} else {
				from.Next.LiveWidgets, to.Next.LiveWidgets = []string{"first", "last"}, []string{"shared", "existing"}
			}
			initial.Boards[source], initial.Boards["target"] = from, to
			if canonical(data) != canonical(initial) {
				t.Fatalf("move must prepend only the requested kind: %s", raw(data))
			}
			run("delete", "", "")
			if item.key == "cardId" {
				delete(initial.LiveCards, "shared")
				to.Now.LiveCards = []string{"existing"}
			} else {
				delete(initial.LiveWidgets, "shared")
				to.Next.LiveWidgets = []string{"existing"}
			}
			initial.Boards["target"] = to
			if canonical(data) != canonical(initial) {
				t.Fatalf("delete must preserve the other kind with the same ID: %s", raw(data))
			}
			run("move", source, item.missing)
			run("delete", "", item.missing)
		})
	}
}

func TestWidgetLayoutOrder(t *testing.T) {
	data := newApplicationData("Source")
	boardID := data.BoardOrder[0]
	board := data.Boards[boardID]
	board.Next.LiveWidgets = []string{"one", "two"}
	data.Boards[boardID] = board
	board.Next.LiveWidgets = []string{"other"}
	data.Boards["target"] = board
	data.BoardOrder = append(data.BoardOrder, "target")
	for _, id := range []string{"one", "two", "other"} {
		data.LiveWidgets[id] = Widget{WidgetID: "test"}
	}
	for _, ids := range [][]string{{"one"}, {"two", "two"}, {"two", "other"}, {"one", "missing"}} {
		var entries []any
		for _, id := range ids {
			entries = append(entries, Object{"liveWidgetId": id, "width": 4, "height": 2})
		}
		before := canonical(data)
		_, err := mutateData(&data, "liveWidget.setLayouts", Object{"boardId": boardID, "liveWidgets": entries}, nil)
		if err == nil || before != canonical(data) {
			t.Fatalf("invalid order %v changed the workspace or was accepted: %v", ids, err)
		}
	}
}
