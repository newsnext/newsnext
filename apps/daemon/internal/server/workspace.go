package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

type Workspace struct {
	mu       sync.RWMutex
	state    workspaceFile
	path     string
	readonly bool
	changed  func(State)
}

func openWorkspace(root string, readonly bool, changed func(State)) (*Workspace, error) {
	w := &Workspace{path: filepath.Join(root, "workspace.json"), readonly: readonly, changed: changed}
	b, err := os.ReadFile(w.path)
	if err == nil {
		var fields Object
		if json.Unmarshal(b, &fields) != nil || len(fields) != 4 || fields["revision"] == nil || fields["settings"] == nil || fields["data"] == nil || fields["secrets"] == nil {
			return nil, fail("WORKSPACE_INVALID_DATA", "Invalid Workspace file")
		}
		decoder := json.NewDecoder(bytes.NewReader(b))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&w.state); err != nil {
			return nil, err
		}
		if number(w.state.Settings["version"]) != 1 {
			return nil, fail("WORKSPACE_INVALID_DATA", "Unsupported settings version")
		}
	} else if errors.Is(err, os.ErrNotExist) {
		boardID := id()
		board := Board{Color: "red", CreatedAt: now(), Layer: "now", Name: "My Board"}
		board.Now.LiveCards = []string{}
		board.Next.LiveWidgets = []string{}
		w.state = workspaceFile{State: State{Revision: 0, Data: ApplicationData{Version: 14, BoardOrder: []string{boardID}, Boards: map[string]Board{boardID: board}, LiveCards: map[string]Card{}, LiveWidgets: map[string]Widget{}}, Settings: clone(contracts.Defaults)}, Secrets: map[string]map[string]string{}}
	} else {
		return nil, err
	}
	if w.state.Revision < 0 || w.state.Revision > 9007199254740991 {
		return nil, fail("WORKSPACE_INVALID_DATA", "Invalid Workspace revision")
	}
	if len(w.state.Settings) != len(contracts.Defaults) {
		return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
	}
	for category, defaults := range contracts.Defaults {
		if category == "version" {
			continue
		}
		current, expected := object(w.state.Settings[category]), object(defaults)
		if len(current) != len(expected) {
			return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
		}
		for key := range expected {
			if _, ok := current[key]; !ok {
				return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
			}
		}
	}
	icon := object(object(w.state.Settings["general"])["feedIcon"])
	if len(icon) != 2 || icon["source"] == nil || icon["template"] == nil {
		return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Feed icon settings")
	}
	settingsPatch := clone(w.state.Settings)
	delete(settingsPatch, "version")
	if _, err := applySettings(w.state.Data, contracts.Defaults, settingsPatch); err != nil {
		return nil, err
	}
	if err := validateData(w.state.Data); err != nil {
		return nil, err
	}
	if w.state.Secrets == nil {
		return nil, fail("WORKSPACE_INVALID_DATA", "Missing secrets")
	}
	if !readonly {
		if err := writePrivate(w.path, w.state); err != nil {
			return nil, err
		}
	}
	return w, nil
}
func writePrivate(path string, value any) error {
	b, err := marshal(value)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".newsnext-write-")
	if err != nil {
		return err
	}
	temporary := file.Name()
	defer os.Remove(temporary)
	if err := file.Chmod(0600); err != nil {
		file.Close()
		return err
	}
	if _, err := file.Write(append(b, '\n')); err != nil {
		file.Close()
		return err
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(temporary, path)
}
func (w *Workspace) Read() State { w.mu.RLock(); defer w.mu.RUnlock(); return clone(w.state.State) }
func (w *Workspace) Mutate(operation func(*workspaceFile) (any, error)) (any, error) {
	w.mu.Lock()
	if w.readonly {
		w.mu.Unlock()
		return nil, fail("READ_ONLY", "Workspace is read-only")
	}
	next := clone(w.state)
	result, err := operation(&next)
	if err == nil {
		err = validateData(next.Data)
	}
	if err == nil {
		next.Revision++
		if next.Revision > 9007199254740991 {
			err = errors.New("Workspace revision exhausted")
		} else {
			err = writePrivate(w.path, next)
		}
	}
	if err != nil {
		w.mu.Unlock()
		return nil, err
	}
	w.state = next
	snapshot := clone(next.State)
	w.mu.Unlock()
	if w.changed != nil {
		w.changed(snapshot)
	}
	return clone(result), nil
}
func (w *Workspace) Secrets(key string) map[string]string {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return clone(w.state.Secrets[key])
}
func validateData(data ApplicationData) error {
	if data.Version != 14 || len(data.BoardOrder) == 0 || data.Boards == nil || data.LiveCards == nil || data.LiveWidgets == nil {
		return fail("WORKSPACE_INVALID_DATA", "Invalid Application data format")
	}
	boards, cards, widgets := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, boardID := range data.BoardOrder {
		board, ok := data.Boards[boardID]
		if !ok || boards[boardID] || strings.TrimSpace(board.Name) == "" || board.Now.LiveCards == nil || board.Next.LiveWidgets == nil {
			return fail("WORKSPACE_INVALID_DATA", "Invalid Board order or contents")
		}
		boards[boardID] = true
		for _, cardID := range board.Now.LiveCards {
			card, ok := data.LiveCards[cardID]
			if !ok || cards[cardID] || card.Patch == nil || card.Source == nil || card.HistoryScopeID == "" {
				return fail("WORKSPACE_INVALID_DATA", "Invalid LiveCard placement")
			}
			cards[cardID] = true
			if err := validate("liveCard.get.output", cardValue(cardID, card)); err != nil {
				return err
			}
		}
		for _, widgetID := range board.Next.LiveWidgets {
			widget, ok := data.LiveWidgets[widgetID]
			if !ok || widgets[widgetID] {
				return fail("WORKSPACE_INVALID_DATA", "Invalid Widget placement")
			}
			widgets[widgetID] = true
			if err := validateWidgetScope(board, widget.DataScope); err != nil {
				return err
			}
			if err := validate("liveWidget.get.output", widgetValue(boardID, widgetID, widget)); err != nil {
				return err
			}
		}
		if err := validate("board.get.output", boardValue(data, boardID)); err != nil {
			return err
		}
	}
	if len(boards) != len(data.Boards) || len(cards) != len(data.LiveCards) || len(widgets) != len(data.LiveWidgets) {
		return fail("WORKSPACE_INVALID_DATA", "Unassigned Workspace entities")
	}
	return nil
}
func cardValue(id string, card Card) Object { out := jsonValue(card); out["cardId"] = id; return out }
func widgetValue(boardID, id string, widget Widget) Object {
	out := jsonValue(widget)
	out["liveWidgetId"] = id
	if boardID != "" {
		out["boardId"] = boardID
	}
	return out
}
func boardValue(data ApplicationData, id string) Object {
	board := data.Boards[id]
	out := jsonValue(board)
	out["id"] = id
	cards := []any{}
	for _, cardID := range board.Now.LiveCards {
		cards = append(cards, cardValue(cardID, data.LiveCards[cardID]))
	}
	widgets := []any{}
	for _, widgetID := range board.Next.LiveWidgets {
		widgets = append(widgets, widgetValue("", widgetID, data.LiveWidgets[widgetID]))
	}
	out["nowLayer"] = Object{"liveCards": cards}
	out["nextLayer"] = Object{"liveWidgets": widgets}
	return out
}
func findCardBoard(data ApplicationData, id string) string {
	for _, boardID := range data.BoardOrder {
		if slices.Contains(data.Boards[boardID].Now.LiveCards, id) {
			return boardID
		}
	}
	return ""
}
func findWidgetBoard(data ApplicationData, id string) string {
	for _, boardID := range data.BoardOrder {
		if slices.Contains(data.Boards[boardID].Next.LiveWidgets, id) {
			return boardID
		}
	}
	return ""
}
func validateWidgetScope(board Board, scope Object) error {
	if scope["type"] == "board" {
		return nil
	}
	if scope["type"] != "cards" {
		return invalid("Invalid Widget scope")
	}
	seen := map[string]bool{}
	for _, id := range stringArray(scope["cardIds"]) {
		if !slices.Contains(board.Now.LiveCards, id) || seen[id] {
			return invalid("Widget scope must use this Board's LiveCards")
		}
		seen[id] = true
	}
	return nil
}
func completeOrder(before, after []string) error {
	if len(before) != len(after) {
		return invalid("Order must include every entry")
	}
	seen := map[string]bool{}
	for _, id := range after {
		if seen[id] || !slices.Contains(before, id) {
			return invalid("Order must include every entry once")
		}
		seen[id] = true
	}
	return nil
}
func merge(target, patch Object) Object {
	if target == nil {
		target = Object{}
	}
	for key, value := range patch {
		target[key] = value
	}
	return target
}
func requireBoard(data ApplicationData, id string) (Board, error) {
	board, ok := data.Boards[id]
	if !ok {
		return Board{}, fmt.Errorf("Board '%s' not found", id)
	}
	return board, nil
}
