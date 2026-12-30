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

func (s *Server) dispatch(ctx context.Context, method string, params Object) (any, error) {
	input, err := validateRequest(method, params)
	if err != nil {
		return nil, err
	}
	if strings.HasPrefix(method, "app.") {
		return s.applicationCall(ctx, method, input)
	}
	switch method {
	case "status":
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
		return s.action(ctx, action, object(input["input"]))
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
		return s.database.queryReadItems(ctx, text(input["feedId"]), array(input["itemIds"]))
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
	return s.action(ctx, *descriptor, input)
}

func (s *Server) action(ctx context.Context, descriptor ActionDescriptor, input Object) (any, error) {
	name := descriptor.Name
	if err := validate(name+".input", input); err != nil {
		return nil, err
	}
	// Typed results and previously validated projections can be returned
	// directly. Validate dynamic descriptors at the Action boundary.
	var result any
	var err error
	switch name {
	case "feed.load":
		return s.runFeedLoad(ctx, input)
	case "developer.runFeed":
		return s.developerRun(ctx, input)
	case "feed.list", "source.list":
		// The catalog validates each immutable listing once before publication.
		return s.catalog.list(ctx, name)
	case "daemon.getWidgets":
		// Discovery validates each Widget before adding its public descriptor.
		return s.widgets.Entries(), nil
	case "liveCard.load", "liveCard.readSnapshot", "liveCard.readSummaries":
		return s.runCardAction(ctx, name, input)
	case "liveWidget.readSnapshot", "liveWidget.load":
		// Widget data is opaque. execute checks the view on both fresh
		// and cached reads and constructs the response envelope itself.
		return s.widgets.execute(ctx, widgetDataRequest{
			liveWidgetID: text(input["liveWidgetId"]), snapshot: name == "liveWidget.readSnapshot", trigger: text(input["trigger"]),
		})
	case "feed.cancel":
		s.loadMu.Lock()
		cancel := s.loadControllers[text(input["requestId"])]
		s.loadMu.Unlock()
		if cancel != nil {
			cancel.cancel()
		}
		return Object{}, nil
	case "daemon.getLogs":
		return s.logs.list(500), nil
	case "daemon.setLogLevel":
		s.logs.mu.Lock()
		s.logs.level = text(input["level"])
		s.logs.mu.Unlock()
		return Object{}, nil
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
		result = feed
	case "source.get":
		source, err := s.catalog.Resolve(ctx, text(input["sourceId"]))
		if err != nil {
			return nil, err
		}
		if source == nil {
			return nil, fail("SOURCE_NOT_FOUND", "Source is unavailable")
		}
		result = clone(source.descriptor())
	case "developer.inspectFeed":
		result, err = s.developerInspect(ctx, input)
	case "board.importOpml":
		return s.importOPML(ctx, text(input["xml"]))
	default:
		switch descriptor.Kind {
		case "query":
			return s.workspace.queryAction(name, input)
		case "mutation":
			// Workspace mutations can retain nested input.
			return s.mutateWorkspace(ctx, name, clone(input))
		}
		return nil, fail("ACTION_NOT_AVAILABLE", "Action is unavailable")
	}
	if err != nil {
		return nil, err
	}
	if err := validate(name+".output", schemaInput(result)); err != nil {
		return nil, err
	}
	return result, nil
}

// Both callers have already validated their input. The socket contract
// further bounds ID lengths and batch sizes and permits only these Actions.
func (s *Server) runCardAction(ctx context.Context, name string, input Object) (any, error) {
	switch name {
	case "liveCard.load":
		return s.loadCard(ctx, text(input["cardId"]))
	case "liveCard.readSnapshot":
		return s.readCard(ctx, text(input["cardId"]))
	case "liveCard.readSummaries":
		return s.cardSummaries(ctx, stringArray(input["cardIds"]))
	}
	return nil, fail("ACTION_NOT_AVAILABLE", "Unknown card Action")
}

func (s *Server) mutateWorkspace(ctx context.Context, name string, input Object) (any, error) {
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
