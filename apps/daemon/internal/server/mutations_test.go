package server

import (
	"fmt"
	"os"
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
