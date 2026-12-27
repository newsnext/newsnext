package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/requestpolicy"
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
		status["paths"] = Object{"config": s.Config.Root, "database": s.Config.Database, "sources": s.Config.Sources, "widgets": s.Config.Widgets, "plugins": s.Config.Plugins, "logs": s.Config.Logs}
		return status, nil
	case "doctor.commands":
		return s.commandDiagnostics(ctx)
	case "stop":
		if len(input) != 0 {
			return nil, invalid("Stop takes no parameters")
		}
		return nil, nil
	case "actions.list":
		return s.listActions(ctx, input), nil
	case "actions.execute":
		name := text(input["name"])
		plugins := s.plugins.current.Load()
		if registered := plugins.find(name); registered != nil {
			if !callerActionScope(ctx).allows(registered.descriptor) {
				return nil, fail("FORBIDDEN", "Action unavailable to Widgets")
			}
			return s.runPluginAction(ctx, registered, object(input["input"]), int64(number(input["timeoutMs"])))
		}
		action, err := callerActionScope(ctx).resolve(name, plugins)
		if err != nil {
			return nil, err
		}
		return s.runBuiltin(ctx, action, object(input["input"]))
	case "collection.status":
		return s.collection.Status(ctx)
	case "history.query":
		return s.queryHistory(ctx, input)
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
		result, err := s.searchNews(ctx, cards, query)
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
		if err == nil {
			err = s.projectCache(ctx, entries)
		}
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
		output, err := s.engine.Run(ctx, "evaluate", Object{"script": code}, "", s.evalHost())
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
	case "widgets.data", "widgets.readSnapshot":
		return s.widgets.execute(ctx, widgetDataRequest{
			widgetID: text(input["widgetId"]), liveWidgetID: text(input["liveWidgetId"]), cardIDs: stringArray(input["cardIds"]), params: object(input["params"]),
			snapshot: method == "widgets.readSnapshot", trigger: text(input["trigger"]),
		})
	case "widgets.list":
		return s.widgets.List(), nil
	case "widgets.preview":
		id := text(input["widgetId"])
		manifest, err := s.widgets.manifest(s.widgets.directory(id))
		if err != nil {
			return nil, err
		}
		if len(object(manifest["view"])) == 0 {
			return nil, invalid("This Widget has no view")
		}
		if s.web == nil {
			return nil, invalid("Web server unavailable")
		}
		s.web.mu.RLock()
		defer s.web.mu.RUnlock()
		if !s.web.enabled {
			return nil, invalid("Enable Web access in NewsNext to preview Widgets")
		}
		return Object{"url": s.web.loopbackURLLocked() + widgetPreviewPrefix + id}, nil
	case "widgets.validate":
		return s.widgets.Validate(text(input["widgetId"]))
	case "widgets.create":
		return s.widgets.Create(text(input["widgetId"]), text(input["preset"]), boolean(input["force"]))
	case "catalog.reload":
		if err := s.catalog.Refresh(ctx); err != nil {
			return nil, err
		}
		if err := s.refreshPlugins(ctx); err != nil {
			return nil, err
		}
		return nil, s.widgets.Refresh(ctx)
	default:
		return nil, &Error{Code: "METHOD_NOT_FOUND", Message: "Unknown method '" + method + "'", RPCCode: -32601}
	}
}

type evalPreviewKey struct{}

// Eval has the business SDK, never the daemon's general RPC dispatcher.
// Both unary and streaming requests pass through this check.
func (s *Server) evalHost() script.Host {
	sdk := func(ctx context.Context, request Object, yield func(any) error) error {
		switch request["method"] {
		case "status", "actions.list", "history.query", "history.search", "history.export",
			"cache.getMany", "cache.putMany", "widgets.data", "widgets.readSnapshot":
		case "actions.execute":
			if request["name"] == "developer.runFeed" {
				ctx = context.WithValue(ctx, evalPreviewKey{}, true)
			}
		default:
			return scriptHostError(fail("FORBIDDEN", "SDK operation unavailable in eval"))
		}
		return scriptHostError(s.SDK(ctx, request, yield))
	}
	return script.Host{SDK: sdk, Plugins: s.plugins.bindings(), RSS: parseRSS}
}

func scriptFetch(fetch requestpolicy.Fetch) requestpolicy.Fetch {
	if fetch == nil {
		return nil
	}
	return func(request *http.Request, options requestpolicy.Options) (*http.Response, error) {
		response, err := fetch(request, options)
		// Preserve native errors and expose structured daemon failures to scripts.
		var failure *Error
		if errors.As(err, &failure) {
			err = scriptHostError(err)
		}
		return response, err
	}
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
		return s.liveCardCatalog(ctx)
	case "app.storageUsage":
		return s.storageUsage(ctx)
	case "app.storagePreview":
		return s.storagePreview(ctx, storageInputRange(input))
	case "app.storageRetention":
		return s.updateStorageRetention(text(input["category"]), text(input["days"]))
	case "app.cleanStorage":
		return s.cleanStorage(ctx, text(input["category"]), text(input["olderThan"]), stringArray(input["streamKeys"]), storageInputRange(input))
	case "app.resetData":
		return s.resetData(ctx, input)
	case "app.patchSettings":
		return s.patchSettings(object(input["patch"]))
	case "app.connection":
		return s.browsers.status(), nil
	case "app.renameBrowserConnection":
		return s.browsers.rename(text(input["browserConnectionId"]), text(input["name"]), "")
	case "app.removeBrowserConnection", "app.relinkBrowserConnection":
		return s.browsers.manage(method, text(input["browserConnectionId"]), text(input["replacementId"]))
	case "app.selectBrowser":
		return s.browsers.Select(text(input["browserConnectionId"]))
	case "app.webAccess":
		settings := s.web.settings()
		settings["proxy"] = s.workspace.networkProxy()
		return settings, nil
	case "app.updateProxy":
		return s.updateProxy(input)
	case "app.checkWebPort":
		return s.web.checkPort(input["port"])
	case "app.updateWebAccess":
		return s.web.configure(input)
	case "app.ranking":
		return s.ranking(ctx, input)
	case "app.invalidateFeedRequests":
		s.invalidateFeedRequests()
		return Object{}, nil
	default:
		return nil, fail("METHOD_NOT_FOUND", "Unknown application method")
	}
}

func (s *Server) Action(ctx context.Context, name string, input Object) (any, error) {
	// Application clients use built-in contracts only, never installed code.
	descriptor := builtinAction(name)
	if descriptor == nil {
		return nil, fail("ACTION_NOT_AVAILABLE", "Unknown Action '"+name+"'")
	}
	return s.runBuiltin(ctx, *descriptor, input)
}

func (s *Server) runBuiltin(ctx context.Context, descriptor ActionDescriptor, input Object) (any, error) {
	name := descriptor.Name
	if err := validate(name+".input", input); err != nil {
		return nil, err
	}
	if descriptor.Kind == "mutation" {
		// Mutation handlers may retain nested input in the Workspace.
		input = clone(input)
	}
	result, err := s.action(ctx, descriptor, input)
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
	case "liveWidget.readSnapshot", "liveWidget.load":
		return s.widgets.execute(ctx, widgetDataRequest{
			liveWidgetID: widgetID, snapshot: name == "liveWidget.readSnapshot", trigger: text(input["trigger"]),
		})
	case "liveWidget.get":
		data := s.workspace.readData()
		boardID, _ := nextLayer.locate(data, widgetID)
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
		// Invalid or unmatched URLs must still expose the editable RSS parameters.
		if input["feedId"] == rssFeedID && input["params"] != nil {
			if rule, _ := s.rssBrowserRule(object(input["params"])); rule != nil {
				feed["network"] = []any{rule}
			}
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
		if scope, ok := ctx.Value(widgetFeedsKey{}).(*widgetFeeds); ok {
			return s.outputFeed(s.loadWidgetFeed(ctx, scope, text(input["feedId"]), object(input["params"])))
		}
		var lease *BrowserLease
		if connectionID := text(input["browserConnectionId"]); connectionID != "" {
			lease = s.browsers.Capture(connectionID)
		}
		return s.outputFeed(s.loadFeed(ctx, text(input["feedId"]), object(input["params"]), text(input["requestId"]), lease))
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
		manifest, err := s.widgets.manifest(s.widgets.directory(text(input["widgetId"])))
		if err != nil {
			return nil, err
		}
		if len(object(manifest["view"])) == 0 {
			return nil, invalid("Data-only Widgets cannot be placed on a Board")
		}
	}
	return s.workspace.Mutate(ctx, func(state *State) (any, error) {
		return applyWorkspaceAction(state, name, input, s.feedDefinitions(feedIDs))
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
