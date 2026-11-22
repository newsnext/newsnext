package server

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"
	"newsnext/server/internal/script"
)

func (s *Server) dispatch(ctx context.Context, method string, input Object) (any, error) {
	if err := validateRequest(method, input); err != nil {
		return nil, err
	}
	if strings.HasPrefix(method, "app.") {
		return s.applicationCall(ctx, method, input)
	}
	switch method {
	case "status":
		if len(input) != 0 {
			return nil, invalid("Status takes no parameters")
		}
		status := s.browsers.status()
		status["capabilities"] = []string{"actions", "history", "historySearch", "rankingHistory", "collectionStatus", "collectionStatusPush", "logsPush", "widgetServer", "widgetData", "localSources"}
		status["daemonVersion"] = contracts.Version
		status["pid"] = os.Getpid()
		status["protocolVersion"] = contracts.ProtocolVersion
		status["startedAt"] = s.startedAt
		status["webUrl"] = s.URL()
		status["sourceCount"] = s.catalog.SourceCount()
		status["paths"] = Object{"config": s.Config.Root, "database": s.Config.Database, "sources": s.Config.Sources, "widgets": s.Config.Widgets, "plugins": s.Config.Plugins, "actions": s.Config.Actions, "logs": s.Config.Logs}
		return status, nil
	case "stop":
		if len(input) != 0 {
			return nil, invalid("Stop takes no parameters")
		}
		return nil, nil
	case "actions.list":
		result := []ActionDescriptor{}
		for _, action := range contracts.Actions {
			if name := text(input["name"]); name != "" && action.Name != name {
				continue
			}
			if prefix := text(input["prefix"]); !strings.HasPrefix(action.Name, prefix) {
				continue
			}
			result = append(result, action)
		}
		return result, nil
	case "actions.execute":
		return s.Action(ctx, text(input["name"]), object(input["input"]))
	case "collection.status":
		return s.collection.Status(ctx)
	case "history.query":
		return s.database.QueryHistory(ctx, input)
	case "history.search":
		cards, err := scopedCards(s.workspace.readData(), stringArray(input["boardIds"]), stringArray(input["cardIds"]))
		if err != nil {
			return nil, err
		}
		limit := int(number(input["limit"]))
		if input["limit"] == nil {
			limit = 50
		}
		if limit < 1 || limit > 250 {
			return nil, invalid("limit must be 1–250")
		}
		offset := 0
		if input["cursor"] != nil {
			if _, err := fmt.Sscan(text(input["cursor"]), &offset); err != nil || offset < 0 {
				return nil, invalid("Invalid search cursor")
			}
		}
		query := clone(input)
		query["limit"] = limit + 1
		query["offset"] = offset
		query["fullText"] = input["searchIn"] == "fullText"
		query["descending"] = input["direction"] != "asc"
		if input["deduplicateBy"] == nil {
			query["deduplicateBy"] = "identity"
		}
		result, err := s.database.Search(ctx, cards, query)
		if err != nil {
			return nil, err
		}
		items := array(result["items"])
		more := len(items) > limit
		if more {
			items = items[:limit]
		}
		page := Object{"items": items, "hasMore": more}
		if more {
			page["nextCursor"] = fmt.Sprint(offset + limit)
		}
		return page, nil
	case "cache.getMany":
		entries, err := s.database.GetCache(ctx, text(input["namespace"]), stringArray(input["keys"]), false)
		return Object{"entries": entries}, err
	case "cache.putMany":
		entries := map[string]json.RawMessage{}
		for _, value := range array(input["entries"]) {
			entry := object(value)
			entries[text(entry["key"])] = raw(entry["value"])
		}
		err := s.database.PutCache(ctx, text(input["namespace"]), entries, int64(number(input["ttlMs"])))
		return Object{"stored": len(array(input["entries"]))}, err
	case "javascript.eval":
		code := text(input["script"])
		if strings.TrimSpace(code) == "" || len(code) > 1024*1024 {
			return nil, invalid("Eval script must be nonempty and <= 1 MiB")
		}
		duration := int64(number(input["timeoutMs"]))
		if duration == 0 {
			duration = 60000
		}
		if duration < 1 || duration > 600000 {
			return nil, invalid("Invalid evaluation timeout")
		}
		ctx, cancel := context.WithTimeout(ctx, time.Duration(duration)*time.Millisecond)
		defer cancel()
		output, err := s.engine.Run(ctx, "execute", Object{"kind": "eval", "script": code}, s.Config.Root, s.scriptHost(), s.httpClient)
		if err != nil {
			return nil, scriptError(err)
		}
		var value Object
		if err := json.Unmarshal(output.Value, &value); err != nil {
			return nil, err
		}
		if boolean(value["hasResult"]) {
			b, err := marshal(value["result"])
			if err != nil {
				return nil, err
			}
			if boolean(input["pretty"]) {
				b, err = json.MarshalIndent(value["result"], "", "  ")
				if err != nil {
					return nil, err
				}
			}
			output.Stdout += string(b) + "\n"
		}
		return Object{"stdout": output.Stdout, "stderr": output.Stderr}, nil
	case "plugins.list":
		return s.catalog.Plugins(), nil
	case "plugins.actions":
		return s.catalog.Actions(true), nil
	case "localActions.list":
		return s.catalog.Actions(false), nil
	case "plugins.execute", "localActions.execute":
		for _, action := range s.catalog.Actions(method == "plugins.execute") {
			if action.Name == text(input["name"]) {
				return s.runAction(ctx, action, object(input["input"]), int64(number(input["timeoutMs"])))
			}
		}
		return nil, fail("ACTION_NOT_AVAILABLE", "Local Action is unavailable")
	case "actions.runDirectory":
		directory := text(input["directory"])
		if !filepath.IsAbs(directory) {
			return nil, invalid("Action directory must be absolute")
		}
		manifest, err := readJSON(filepath.Join(directory, "action.json"))
		if err != nil {
			return nil, err
		}
		if err := validate("action", manifest); err != nil {
			return nil, err
		}
		return s.runAction(ctx, localAction{Directory: directory, InputSchema: object(manifest["inputSchema"]), OutputSchema: object(manifest["outputSchema"])}, object(input["input"]), int64(number(input["timeoutMs"])))
	case "widgets.data", "widgets.readSnapshot":
		trigger := text(input["trigger"])
		if trigger == "" {
			trigger = "manual"
		}
		if trigger != "manual" && trigger != "visible" {
			return nil, invalid("Invalid Widget trigger")
		}
		return s.widgets.execute(ctx, text(input["widgetId"]), stringArray(input["cardIds"]), object(input["params"]), method == "widgets.readSnapshot", trigger)
	case "widgets.list":
		return s.widgets.List(), nil
	case "widgets.validate":
		return s.widgets.Validate(text(input["widgetId"]))
	case "widgets.create":
		return s.widgets.Create(text(input["widgetId"]), text(input["preset"]), boolean(input["force"]))
	case "catalog.reload":
		if err := s.catalog.Refresh(ctx); err != nil {
			return nil, err
		}
		return nil, s.widgets.Refresh(ctx)
	default:
		return nil, &Error{Code: "METHOD_NOT_FOUND", Message: "Unknown method '" + method + "'", RPCCode: -32601}
	}
}
func (s *Server) scriptCall(ctx context.Context, method string, params json.RawMessage) (any, error) {
	input := Object{}
	if err := json.Unmarshal(params, &input); err != nil {
		return nil, err
	}
	value, err := s.Call(ctx, method, input)
	return value, scriptHostError(err)
}
func (s *Server) scriptHost() script.Host {
	var lease *BrowserLease
	if s.browsers != nil {
		lease = s.browsers.Capture()
	}
	return script.Host{Call: s.scriptCall, Fetch: func(request *http.Request) (*http.Response, error) {
		if s.browsers == nil {
			return nil, fail("BROWSER_DISCONNECTED", "Browser is unavailable")
		}
		response, err := s.browsers.Fetch(request, lease)
		return response, scriptHostError(err)
	}, RSS: parseRSS, SDK: func(ctx context.Context, request Object, yield func(any) error) error {
		return scriptHostError(s.SDK(context.WithValue(ctx, browserLeaseKey{}, lease), request, yield))
	}}
}
func scriptHostError(err error) error {
	if err != nil {
		failure := errorValue(err)
		return &script.Error{Code: failure.Code, Message: failure.Message, LoginURL: failure.LoginURL, Diagnostics: failure.Diagnostics}
	}
	return nil
}
func scriptError(err error) error {
	if failure, ok := err.(*script.Error); ok {
		return &Error{Code: failure.Code, Message: failure.Message, LoginURL: failure.LoginURL, Diagnostics: failure.Diagnostics}
	}
	return err
}
func (s *Server) runAction(ctx context.Context, action localAction, input Object, timeout int64) (any, error) {
	if err := validateJSONSchema(action.InputSchema, input); err != nil {
		return nil, invalid(err.Error())
	}
	entry, err := safeFile(action.Directory, "index.mjs")
	if err != nil {
		return nil, err
	}
	if timeout == 0 {
		timeout = 60000
	}
	if timeout < 1 || timeout > 600000 {
		return nil, invalid("Invalid Action timeout")
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Millisecond)
	defer cancel()
	output, err := s.engine.Run(ctx, "execute", Object{"kind": "action", "entry": entry, "input": input}, action.Directory, s.scriptHost(), s.httpClient)
	if err != nil {
		return nil, scriptError(err)
	}
	var value any
	if err := json.Unmarshal(output.Value, &value); err != nil {
		return nil, err
	}
	if err := validateJSONSchema(action.OutputSchema, value); err != nil {
		return nil, err
	}
	return value, nil
}
func (s *Server) applicationCall(ctx context.Context, method string, input Object) (any, error) {
	switch method {
	case "app.info":
		environment := "development"
		if s.Config.Production {
			environment = "production"
		}
		return Object{"deepLinkScheme": contracts.Environments[environment]["deepLinkScheme"]}, nil
	case "app.state":
		return s.workspace.Read(), nil
	case "app.markItemRead":
		feedID, itemID := text(input["feedId"]), text(input["itemId"])
		err := s.database.markItemRead(ctx, feedID, itemID)
		if err == nil {
			s.events.publish(Event{Name: "itemsRead", Payload: Object{"feedId": feedID, "itemIds": []string{itemID}}})
		}
		return Object{}, err
	case "app.readItems":
		return s.database.queryReadItems(ctx, text(input["feedId"]), stringArray(input["itemIds"]))
	case "app.action":
		return s.Action(ctx, text(input["name"]), object(input["input"]))
	case "app.feedCatalog":
		return s.settingsCatalog(ctx)
	case "app.exportData":
		return s.exportData(input)
	case "app.importData":
		return s.importData(ctx, input)
	case "app.resetData":
		return s.resetData(ctx, input)
	case "app.patchSettings":
		return s.patchSettings(object(input["patch"]))
	case "app.connection":
		return s.browsers.status(), nil
	case "app.selectBrowser":
		return s.browsers.Select(text(input["browserId"]))
	case "app.identifyBrowser":
		return s.identifyBrowser(ctx, input)
	case "app.webAccess":
		return s.web.settings(), nil
	case "app.checkWebPort":
		return s.web.checkPort(input["port"])
	case "app.updateWebAccess":
		return s.web.configure(input)
	case "app.ranking":
		return s.ranking(ctx, input)
	case "app.invalidateFeedRequests":
		s.loadMu.Lock()
		s.generation++
		s.loadMu.Unlock()
		return Object{}, nil
	default:
		return nil, fail("METHOD_NOT_FOUND", "Unknown application method")
	}
}

var browserIdentityChallenge = regexp.MustCompile(`^[a-f0-9]{32}$`)

func (s *Server) identifyBrowser(ctx context.Context, input Object) (any, error) {
	challenge, origin := text(input["challenge"]), text(input["origin"])
	parsed, err := url.Parse(origin)
	if !browserIdentityChallenge.MatchString(challenge) || err != nil || parsed.Host == "" || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || origin != parsed.Scheme+"://"+parsed.Host {
		return nil, invalid("Invalid browser identity request")
	}
	s.browsers.mu.Lock()
	ids := []string{}
	for id := range s.browsers.clients {
		ids = append(ids, id)
	}
	s.browsers.mu.Unlock()
	matches := make(chan string, len(ids))
	var requests sync.WaitGroup
	for _, id := range ids {
		requests.Go(func() {
			ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
			defer cancel()
			result, err := s.browsers.Execute(ctx, Object{"name": "browser.identify", "input": input}, nil, id)
			if err == nil && string(result) == "true" {
				matches <- id
			}
		})
	}
	requests.Wait()
	close(matches)
	if len(matches) == 1 {
		return <-matches, nil
	}
	return nil, nil
}

func (s *Server) Action(ctx context.Context, name string, input Object) (any, error) {
	var descriptor *ActionDescriptor
	for index := range contracts.Actions {
		if contracts.Actions[index].Name == name {
			descriptor = &contracts.Actions[index]
			break
		}
	}
	if descriptor == nil {
		return nil, fail("ACTION_NOT_AVAILABLE", "Unknown Action '"+name+"'")
	}
	if err := validate(name+".input", input); err != nil {
		return nil, err
	}
	if descriptor.Kind == "mutation" {
		// Mutation handlers may retain nested input in the Workspace.
		input = clone(input)
	}
	result, err := s.action(ctx, *descriptor, input)
	if err != nil {
		return nil, err
	}
	if err := validate(name+".output", jsonValueForSchema(result)); err != nil {
		return nil, err
	}
	return result, nil
}
func jsonValueForSchema(value any) any {
	var result any
	json.Unmarshal(raw(value), &result)
	return result
}
func (s *Server) action(ctx context.Context, descriptor ActionDescriptor, input Object) (any, error) {
	name := descriptor.Name
	boardID, cardID, widgetID := text(input["boardId"]), text(input["cardId"]), text(input["liveWidgetId"])
	switch name {
	case "daemon.getStatus":
		return Object{"ready": true, "state": "connected", "capabilities": []string{"history", "collectionStatus", "widgetData"}, "widgetServerOrigin": "", "daemonVersion": contracts.Version}, nil
	case "daemon.getWidgets":
		return s.widgets.Entries(), nil
	case "daemon.getLogs":
		return s.logs.list(500), nil
	case "daemon.setLogLevel":
		s.logs.mu.Lock()
		s.logs.level = text(input["level"])
		s.logs.mu.Unlock()
		return Object{}, nil
	case "board.list":
		data := s.workspace.readData()
		result := []any{}
		for _, id := range data.BoardOrder {
			result = append(result, boardValue(data, id))
		}
		return result, nil
	case "board.get", "board.listLiveCards", "board.listLiveWidgets", "nowLayer.getLiveCards":
		data := s.workspace.readData()
		if _, err := requireBoard(data, boardID); err != nil {
			return nil, err
		}
		board := boardValue(data, boardID)
		if name == "board.get" {
			return board, nil
		}
		if name == "board.listLiveCards" {
			return object(board["nowLayer"])["liveCards"], nil
		}
		if name == "board.listLiveWidgets" {
			return object(board["nextLayer"])["liveWidgets"], nil
		}
		result := []any{}
		for _, id := range data.Boards[boardID].Now.LiveCards {
			result = append(result, Object{"boardId": boardID, "cardId": id, "feedId": data.LiveCards[id].FeedID})
		}
		return result, nil
	case "liveCard.list":
		cards, _ := scopedCards(s.workspace.readData(), nil, nil)
		result := []any{}
		for _, card := range cards {
			result = append(result, cardValue(card.ID, card.Card))
		}
		return result, nil
	case "liveCard.get":
		card, ok := s.workspace.readCard(cardID)
		if !ok {
			return nil, fail("LIVE_CARD_FAILED", "LiveCard is unavailable")
		}
		return cardValue(cardID, card), nil
	case "liveWidget.list":
		data := s.workspace.readData()
		result := []any{}
		for _, boardID := range data.BoardOrder {
			for _, id := range data.Boards[boardID].Next.LiveWidgets {
				result = append(result, widgetValue(boardID, id, data.LiveWidgets[id]))
			}
		}
		return result, nil
	case "liveWidget.get":
		data := s.workspace.readData()
		boardID := findWidgetBoard(data, widgetID)
		if boardID == "" {
			return nil, invalid("Widget is unavailable")
		}
		return widgetValue(boardID, widgetID, data.LiveWidgets[widgetID]), nil
	case "feed.list":
		if err := s.catalog.ResolveAll(ctx); err != nil {
			return nil, err
		}
		return sortedFeeds(s.catalog.Feeds()), nil
	case "feed.get":
		feed, err := s.resolveFeed(ctx, text(input["feedId"]))
		if err != nil {
			return nil, err
		}
		if feed == nil {
			return nil, fail("FEED_NOT_FOUND", "Feed is unavailable")
		}
		return feed, nil
	case "source.list", "source.get":
		if name == "source.get" {
			if _, err := s.catalog.Resolve(ctx, text(input["sourceId"])); err != nil {
				return nil, err
			}
		} else if err := s.catalog.ResolveAll(ctx); err != nil {
			return nil, err
		}
		sources := map[string]Object{}
		order := []string{}
		for _, feed := range sortedFeeds(s.catalog.Feeds()) {
			id, _, _ := strings.Cut(text(feed["id"]), ":")
			source := sources[id]
			if source == nil {
				source = clone(object(feed["source"]))
				source["id"] = id
				source["feeds"] = []any{}
				sources[id] = source
				order = append(order, id)
			}
			source["feeds"] = append(array(source["feeds"]), feed)
		}
		if name == "source.get" {
			source := sources[text(input["sourceId"])]
			if source == nil {
				return nil, fail("SOURCE_NOT_FOUND", "Source is unavailable")
			}
			return source, nil
		}
		result := []any{}
		for _, id := range order {
			result = append(result, sources[id])
		}
		return result, nil
	case "feed.load":
		return s.loadFeed(ctx, text(input["feedId"]), object(input["params"]), text(input["requestId"]), nil)
	case "feed.cancel":
		s.loadMu.Lock()
		cancel := s.loadControllers[text(input["requestId"])]
		s.loadMu.Unlock()
		if cancel != nil {
			cancel.cancel()
		}
		return Object{}, nil
	case "liveCard.load":
		return s.loadCard(ctx, cardID)
	case "liveCard.readSnapshot":
		return s.readCard(ctx, cardID)
	case "liveCard.readSummaries":
		return s.cardSummaries(ctx, stringArray(input["cardIds"]))
	case "browser.openLogin", "browser.readPage":
		if err := (sourceTransport{hosts: []string{"*"}}).checkURL(text(input["url"])); err != nil {
			return nil, err
		}
		lease, _ := ctx.Value(browserLeaseKey{}).(*BrowserLease)
		if lease == nil {
			lease = s.browsers.Capture()
		}
		operation, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		data, err := s.browsers.Execute(operation, Object{"name": name, "input": input}, lease, "")
		if err != nil {
			return nil, err
		}
		var result any
		err = json.Unmarshal(data, &result)
		return result, err
	case "developer.inspectFeed":
		return s.developerInspect(ctx, input)
	case "developer.runFeed":
		return s.developerRun(ctx, input)
	case "board.importOpml":
		return s.importOPML(ctx, text(input["xml"]))
	}
	if descriptor.Kind != "mutation" {
		return nil, fail("ACTION_NOT_AVAILABLE", "Action is unavailable")
	}
	var feedIDs []string
	switch name {
	case "liveCard.create":
		feedIDs = []string{text(input["feedId"])}
	case "board.create":
		for _, card := range array(input["liveCards"]) {
			feedIDs = append(feedIDs, text(object(card)["feedId"]))
		}
	}
	for _, id := range feedIDs {
		if _, err := s.resolveFeedExecution(ctx, id); err != nil {
			return nil, err
		}
	}
	if name == "liveWidget.create" && s.widgets != nil {
		manifest, err := s.widgets.manifest(s.widgets.allLocations()[text(input["widgetId"])])
		if err != nil {
			return nil, err
		}
		if len(object(manifest["view"])) == 0 {
			return nil, invalid("Data-only Widgets cannot be placed on a Board")
		}
	}
	return s.workspace.Mutate(ctx, func(state *State) (any, error) {
		result, err := mutateData(&state.Data, name, input, s.feedDefinitions(feedIDs))
		if err != nil {
			return nil, err
		}
		general := object(state.Settings["general"])
		if name == "board.delete" && general["defaultBoardId"] == boardID {
			target := text(input["targetBoardId"])
			if target == "" {
				target = state.Data.BoardOrder[0]
			}
			general["defaultBoardId"] = target
		}
		if name == "application.replace" {
			if id := text(general["defaultBoardId"]); id != "" {
				if _, ok := state.Data.Boards[id]; !ok {
					general["defaultBoardId"] = state.Data.BoardOrder[0]
				}
			}
			return state.Data, nil
		}
		switch name {
		case "board.create":
			id := text(object(result)["boardId"])
			return Object{"boardId": id, "board": boardValue(state.Data, id)}, nil
		case "board.update":
			return boardValue(state.Data, boardID), nil
		case "liveCard.create":
			id := text(object(result)["cardId"])
			return Object{"cardId": id, "liveCard": cardValue(id, state.Data.LiveCards[id])}, nil
		case "liveWidget.create":
			id := text(object(result)["liveWidgetId"])
			return Object{"liveWidgetId": id, "liveWidget": widgetValue(boardID, id, state.Data.LiveWidgets[id])}, nil
		case "nowLayer.setManualOrder":
			result := []any{}
			for _, id := range state.Data.Boards[boardID].Now.LiveCards {
				result = append(result, Object{"boardId": boardID, "cardId": id, "feedId": state.Data.LiveCards[id].FeedID})
			}
			return result, nil
		case "nextLayer.setManualOrder", "liveWidget.setLayouts":
			result := []any{}
			for _, id := range state.Data.Boards[boardID].Next.LiveWidgets {
				result = append(result, widgetValue(boardID, id, state.Data.LiveWidgets[id]))
			}
			return result, nil
		}
		if strings.HasPrefix(name, "liveCard.") && name != "liveCard.delete" {
			return cardValue(cardID, state.Data.LiveCards[cardID]), nil
		}
		if strings.HasPrefix(name, "liveWidget.") && name != "liveWidget.delete" {
			return widgetValue(findWidgetBoard(state.Data, widgetID), widgetID, state.Data.LiveWidgets[widgetID]), nil
		}
		return Object{}, nil
	})
}
func sortedFeeds(feeds map[string]Object) []Object {
	keys := []string{}
	for key := range feeds {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	result := []Object{}
	for _, key := range keys {
		result = append(result, feeds[key])
	}
	return result
}
