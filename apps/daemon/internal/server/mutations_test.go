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
			_, err := mutateData(&data, fixture.Name, fixture.Input, nil)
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
	for _, layer := range []struct{ action, key string }{{"nowLayer.moveCard", "cardId"}, {"nextLayer.moveWidget", "liveWidgetId"}} {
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
