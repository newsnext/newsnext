package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"

	"github.com/MoeForge/moego/json"
)

const maxStateRevision = 9007199254740991

type Workspace struct {
	mu       sync.RWMutex
	state    workspaceFile
	rules    newsRules
	path     string
	root     string
	db       *sql.DB
	readonly bool
	changed  func(Event)
	pending  bool
}

func openWorkspace(root string, readonly bool, changed func(Event)) (*Workspace, error) {
	w := &Workspace{root: root, path: filepath.Join(root, "data", "newsnext.workspace.db"), readonly: readonly, changed: changed}
	success := false
	defer func() {
		if !success {
			w.Close()
		}
	}()
	created, err := w.load()
	if err != nil {
		return nil, err
	}
	if w.state.Revision > maxStateRevision {
		return nil, fail("WORKSPACE_INVALID_DATA", "Invalid Workspace revision")
	}
	settings, err := validatedSettings(w.state.Data, w.state.Settings)
	if err != nil {
		return nil, err
	}
	w.rules, err = compileBlockRules(w.state.Data, object(settings["general"])["blockRules"])
	if err != nil {
		return nil, err
	}
	w.state.Settings = settings
	if err := validateData(w.state.Data); err != nil {
		return nil, err
	}
	if err := w.state.Retention.validate(); err != nil {
		return nil, err
	}
	if !w.state.Proxy.Valid() {
		return nil, fail("WORKSPACE_INVALID_DATA", "Invalid proxy settings")
	}
	if err := validateWebConfig(w.state.Web); err != nil {
		return nil, err
	}
	if w.state.Browser.Revision == "" {
		return nil, fail("WORKSPACE_INVALID_DATA", "Missing browser selection revision")
	}
	if !readonly {
		if created {
			err = w.createStorage()
		} else {
			err = w.enableStorageWrites()
		}
		if err != nil {
			return nil, err
		}
		if err := w.flushPending(); err != nil {
			return nil, err
		}
	}
	success = true
	return w, nil
}
func (w *Workspace) Close() error {
	if w.db != nil {
		return w.db.Close()
	}
	return nil
}
func writePrivate(path string, value any) error {
	b, err := marshal(value)
	if err != nil {
		return err
	}
	return writePrivateBytes(path, append(b, '\n'))
}
func writePrivateBytes(path string, b []byte) error {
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
	if _, err := file.Write(b); err != nil {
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

// Encode under the read lock so streams can write after unlocking without a deep copy.
func (w *Workspace) initialEvent() Event {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return Event{Name: "state", Payload: raw(w.state.State)}
}

func (w *Workspace) revision() uint64 {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.state.Revision
}
func (w *Workspace) readCard(id string) (Card, bool) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	card, ok := w.state.Data.LiveCards[id]
	return clone(card), ok
}

// Summaries use the Source from the Feed or snapshot. Only copy the card's
// identity, binding and overrides that contribute to its data or input key.
func (w *Workspace) readSummaryCards(ids []string) map[string]Card {
	w.mu.RLock()
	defer w.mu.RUnlock()
	all := w.state.Data.LiveCards
	cards := make(map[string]Card, min(len(ids), len(all)))
	for _, id := range ids {
		card, ok := all[id]
		if !ok {
			continue
		}
		view := Card{
			FeedID: card.FeedID, HistoryScopeID: card.HistoryScopeID,
			CreatedAt: card.CreatedAt, BrowserConnectionID: card.BrowserConnectionID,
		}
		if len(card.Metadata) > 0 {
			view.Metadata = clone(card.Metadata)
		}
		if params := object(card.Patch["params"]); len(params) > 0 {
			view.Patch = Object{"params": clone(params)}
		}
		cards[id] = view
	}
	return cards
}

func (w *Workspace) readData() ApplicationData {
	data, _ := w.readDataRevision()
	return data
}
func (w *Workspace) readDataRevision() (ApplicationData, uint64) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return clone(w.state.Data), w.state.Revision
}
func (w *Workspace) widgetScope() (ApplicationData, newsRules) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return clone(w.state.Data), w.rules
}
func (w *Workspace) readSettings() settingsState {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return clone(w.state.settingsState())
}

type workspaceCommitKey struct{}

// The committed snapshot is shared by RPC and event streams. Treat its JSON and settings
// as read-only once published.
type workspaceSnapshot struct {
	json.RawMessage
	settings settingsState
}

func (w *Workspace) Mutate(ctx context.Context, operation func(*State) (any, error)) (any, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.readonly {
		return nil, fail("READ_ONLY", "Workspace is read-only")
	}
	if w.state.Revision == maxStateRevision {
		return nil, errors.New("Workspace revision exhausted")
	}
	next := w.state
	next.State = clone(w.state.State)
	result, err := operation(&next.State)
	if err != nil {
		return nil, err
	}
	if err := validateDataChanges(w.state.Data, next.Data, &next.Browser); err != nil {
		return nil, err
	}
	next.Revision++
	observeCommit, _ := ctx.Value(workspaceCommitKey{}).(func(json.RawMessage))
	var snapshot workspaceSnapshot
	if w.changed != nil || observeCommit != nil {
		body, err := marshal(next.State)
		if err != nil {
			return nil, err
		}
		snapshot = workspaceSnapshot{RawMessage: body, settings: clone(next.settingsState())}
	}
	rules := w.rules
	if reflect.DeepEqual(w.state.Settings, next.Settings) {
		if err := w.flushPending(); err != nil {
			return nil, err
		}
		err = w.persistData(w.state.Data, next, false)
	} else {
		rules, err = w.nextBlockRules(next.Data, next.Settings)
		if err != nil {
			return nil, err
		}
		err = w.persistPair(next)
	}
	if err != nil {
		return nil, err
	}
	w.state, w.rules = next, rules
	if w.changed != nil {
		w.changed(Event{Name: "state", Payload: snapshot})
	}
	if observeCommit != nil {
		observeCommit(snapshot.RawMessage)
	}
	return clone(result), nil
}

// The callback may edit the configuration copy and use Data to validate Board references.
func (w *Workspace) updateConfig(operation func(*persistedConfig, ApplicationData) error) (settingsState, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.readonly {
		return settingsState{}, fail("READ_ONLY", "Workspace is read-only")
	}
	current := w.state.configFile()
	next := clone(current)
	if err := operation(&next, w.state.Data); err != nil {
		return settingsState{}, err
	}
	if reflect.DeepEqual(current, next) {
		return clone(w.state.settingsState()), nil
	}
	if err := validateWebConfig(next.Web); err != nil {
		return settingsState{}, err
	}
	rules := w.rules
	settingsChanged := !reflect.DeepEqual(current.Settings, next.Settings)
	if settingsChanged {
		if current.Revision == maxStateRevision {
			return settingsState{}, errors.New("Workspace revision exhausted")
		}
		var err error
		rules, err = w.nextBlockRules(w.state.Data, next.Settings)
		if err != nil {
			return settingsState{}, err
		}
		next.Revision++
	}
	if err := w.flushPending(); err != nil {
		return settingsState{}, err
	}
	if err := writePrivate(w.configPath(), next); err != nil {
		return settingsState{}, err
	}
	w.state.Revision, w.state.Settings, w.rules = next.Revision, next.Settings, rules
	w.state.Proxy = next.Proxy
	w.state.Retention = next.Retention
	w.state.Web, w.state.Browser = next.Web, next.Browser
	snapshot := clone(w.state.settingsState())
	if settingsChanged && w.changed != nil {
		w.changed(Event{Name: "settings.changed", Payload: snapshot})
	}
	return snapshot, nil
}
func (w *Workspace) nextBlockRules(data ApplicationData, settings Object) (newsRules, error) {
	next := object(settings["general"])["blockRules"]
	if reflect.DeepEqual(object(w.state.Settings["general"])["blockRules"], next) {
		return w.rules, nil
	}
	return compileBlockRules(data, next)
}

func newApplicationData(name string) ApplicationData {
	boardID := id()
	board := Board{Name: name, Color: "red", CreatedAt: now(), Layer: "now"}
	board.Now.LiveCards, board.Next.LiveWidgets = []string{}, []string{}
	return ApplicationData{
		Version: applicationDataVersion, BoardOrder: []string{boardID},
		Boards: map[string]Board{boardID: board}, LiveCards: map[string]Card{}, LiveWidgets: map[string]Widget{},
	}
}

func validateData(data ApplicationData) error {
	return validateDataChanges(ApplicationData{}, data, nil)
}

// previous has already passed validation. Relationships still need a full
// pass, but an identical Board projection has already passed its schema.
func validateDataChanges(previous, data ApplicationData, connections *browserSelection) error {
	// Reject stale picker submissions racing with removal or a profile relink.
	unavailable := func(connectionID, previousID string) bool {
		return connections != nil && connectionID != "" && connectionID != previousID && connections.index(connectionID) < 0
	}
	if data.Version != applicationDataVersion || len(data.BoardOrder) == 0 || data.Boards == nil || data.LiveCards == nil || data.LiveWidgets == nil {
		return fail("WORKSPACE_INVALID_DATA", "Invalid Application data format")
	}
	boards, cards, widgets := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, boardID := range data.BoardOrder {
		board, ok := data.Boards[boardID]
		if !ok || boards[boardID] || strings.TrimSpace(board.Name) == "" || board.Now.LiveCards == nil || board.Next.LiveWidgets == nil {
			return fail("WORKSPACE_INVALID_DATA", "Invalid Board order or contents")
		}
		boards[boardID] = true
		changed := len(data.Boards) == 1 || !reflect.DeepEqual(previous.Boards[boardID], board)
		for _, cardID := range board.Now.LiveCards {
			card, ok := data.LiveCards[cardID]
			if !ok || cards[cardID] || card.Patch == nil || card.Source == nil || card.HistoryScopeID == "" {
				return fail("WORKSPACE_INVALID_DATA", "Invalid LiveCard placement")
			}
			if unavailable(card.BrowserConnectionID, previous.LiveCards[cardID].BrowserConnectionID) {
				return invalid("Unknown browser connection")
			}
			cards[cardID] = true
			changed = changed || !reflect.DeepEqual(previous.LiveCards[cardID], card)
		}
		for _, widgetID := range board.Next.LiveWidgets {
			widget, ok := data.LiveWidgets[widgetID]
			if !ok || widgets[widgetID] {
				return fail("WORKSPACE_INVALID_DATA", "Invalid Widget placement")
			}
			if unavailable(widget.BrowserConnectionID, previous.LiveWidgets[widgetID].BrowserConnectionID) {
				return invalid("Unknown browser connection")
			}
			widgets[widgetID] = true
			changed = changed || !reflect.DeepEqual(previous.LiveWidgets[widgetID], widget)
		}
		// The Board contract validates the board ID and the full ordered Card and Widget payloads.
		if changed {
			if err := validate("board.get.output", boardValue(data, boardID)); err != nil {
				return err
			}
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
func boardCards(data ApplicationData, board Board) []any {
	cards := make([]any, len(board.Now.LiveCards))
	for i, cardID := range board.Now.LiveCards {
		cards[i] = cardValue(cardID, data.LiveCards[cardID])
	}
	return cards
}

func boardWidgets(data ApplicationData, ids []string, owner string) []any {
	widgets := make([]any, len(ids))
	for i, widgetID := range ids {
		widgets[i] = widgetValue(owner, widgetID, data.LiveWidgets[widgetID])
	}
	return widgets
}

func boardValue(data ApplicationData, id string) Object {
	board := data.Boards[id]
	out := jsonValue(board)
	out["id"] = id
	out["nowLayer"] = Object{"liveCards": boardCards(data, board)}
	out["nextLayer"] = Object{"liveWidgets": boardWidgets(data, board.Next.LiveWidgets, "")}
	return out
}
func requireBoard(data ApplicationData, id string) (Board, error) {
	board, ok := data.Boards[id]
	if !ok {
		return Board{}, fmt.Errorf("Board '%s' not found", id)
	}
	return board, nil
}
