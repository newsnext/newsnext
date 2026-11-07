package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"
)

type loadController struct{ cancel context.CancelFunc }
type sharedLoad struct {
	Load Load
	Used bool
}

func (s *Server) loadFeed(ctx context.Context, feedID string, requested Object, requestID string, lease *BrowserLease) (Load, error) {
	sourceID, key, ok := strings.Cut(feedID, ":")
	if !ok {
		return Load{}, invalid("Invalid Feed ID")
	}
	source, err := s.catalog.Resolve(ctx, sourceID)
	if err != nil {
		return Load{}, err
	}
	var feed Object
	if source != nil {
		feed = source.Feeds[feedID]
	}
	if source == nil || feed == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	if lease == nil {
		lease = s.browsers.Capture()
	}
	params, err := normalizeFeedParams(ctx, feed, requested)
	if err != nil {
		return Load{}, err
	}
	s.loadMu.Lock()
	generation := s.generation
	s.loadMu.Unlock()
	cacheKey := fingerprint("feed-result", []any{feedID, feed["version"], source.Revision, params, lease.ID, lease.Revision, generation})
	cache, err := s.database.GetCache(ctx, "app-feed", []string{cacheKey}, false)
	if err != nil {
		return Load{}, err
	}
	if entry, ok := cache[cacheKey]; ok {
		var cached struct {
			Response    Load `json:"response"`
			BrowserUsed bool `json:"browserUsed"`
		}
		if json.Unmarshal(entry.Value, &cached) == nil && now()-cached.Response.FetchedAt < 70000 {
			lease.Used.Store(cached.BrowserUsed)
			if cached.BrowserUsed {
				if err := s.browsers.Assert(lease); err != nil {
					return Load{}, err
				}
			}
			cached.Response.FetchProtected = true
			cached.Response.LoadedAt = now()
			return cached.Response, nil
		}
	}
	result := s.loads.DoChan(cacheKey, func() (any, error) {
		ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
		defer cancel()
		if requestID != "" {
			s.loadMu.Lock()
			controller := &loadController{cancel: cancel}
			s.loadControllers[requestID] = controller
			s.loadMu.Unlock()
			defer func() {
				s.loadMu.Lock()
				if s.loadControllers[requestID] == controller {
					delete(s.loadControllers, requestID)
				}
				s.loadMu.Unlock()
			}()
		}
		load, err := s.executeFeed(ctx, source, key, params, lease, nil)
		if err != nil {
			return nil, err
		}
		if lease.Used.Load() {
			if err := s.browsers.Assert(lease); err != nil {
				return nil, err
			}
		}
		if !s.Config.Readonly {
			if err := s.database.PutCache(ctx, "app-feed", map[string]json.RawMessage{cacheKey: raw(Object{"response": load, "browserUsed": lease.Used.Load()})}, 30*86400000); err != nil {
				return nil, err
			}
		}
		return sharedLoad{load, lease.Used.Load()}, nil
	})
	select {
	case result := <-result:
		if result.Err != nil {
			return Load{}, result.Err
		}
		shared := result.Val.(sharedLoad)
		lease.Used.Store(shared.Used)
		if shared.Used {
			if err := s.browsers.Assert(lease); err != nil {
				return Load{}, err
			}
		}
		return shared.Load, nil
	case <-ctx.Done():
		return Load{}, ctx.Err()
	}
}
func (s *Server) executeFeed(ctx context.Context, source *Source, key string, params Object, lease *BrowserLease, traces *[]Object) (Load, error) {
	if source == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	feedID := source.ID + ":" + key
	feed := source.Feeds[feedID]
	if feed == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	if rules := array(feed["requestRules"]); len(rules) > 0 {
		all := []any{}
		for _, feed := range sortedFeeds(s.catalog.Feeds()) {
			all = append(all, array(feed["requestRules"])...)
		}
		all = append(all, rules...)
		unique := []any{}
		seen := map[string]bool{}
		for _, rule := range all {
			key := canonical(rule)
			if !seen[key] {
				seen[key] = true
				unique = append(unique, rule)
			}
		}
		all = unique
		if _, err := s.browsers.Execute(ctx, Object{"name": "browser.rules", "input": Object{"rules": all}}, lease, ""); err != nil {
			return Load{}, err
		}
	}
	definitions := array(feed["secrets"])
	secretID := source.SecretID
	if secretID == "" {
		secretID = source.ID
	}
	secretKey := canonical([]string{secretID, func() string {
		if lease.ID != "" {
			return lease.ID
		}
		return "daemon"
	}()})
	saved := s.workspace.Secrets(secretKey)
	secrets := map[string]string{}
	for _, value := range definitions {
		definition := object(value)
		name := text(definition["key"])
		if definition["cache"] != false {
			if value, ok := saved[name]; ok {
				secrets[name] = value
			}
		}
	}
	unresolved := []any{}
	for _, value := range definitions {
		definition := object(value)
		name := text(definition["key"])
		if definition["cache"] == false {
			delete(secrets, name)
		}
		if secrets[name] == "" {
			unresolved = append(unresolved, definition)
		}
	}
	if len(unresolved) > 0 {
		data, err := s.browsers.Execute(ctx, Object{"name": "browser.secrets", "input": Object{"definitions": unresolved}}, lease, "")
		if err != nil {
			return Load{}, err
		}
		var resolved map[string]string
		if err := json.Unmarshal(data, &resolved); err != nil {
			return Load{}, err
		}
		for key, value := range resolved {
			secrets[key] = value
		}
	}
	for _, value := range definitions {
		definition := object(value)
		if definition["required"] != false && secrets[text(definition["key"])] == "" {
			return Load{}, &Error{Code: "FEED_LOGIN_REQUIRED", Message: "Sign in to the source website", LoginURL: text(definition["origin"])}
		}
	}
	updateSecrets := func(updates Object) error {
		accepted := map[string]string{}
		for _, value := range definitions {
			definition := object(value)
			name := text(definition["key"])
			if definition["cache"] != false {
				if value, ok := updates[name].(string); ok {
					accepted[name] = value
				}
			}
		}
		if len(accepted) == 0 || s.Config.Readonly {
			return nil
		}
		if lease.Used.Load() {
			if err := s.browsers.Assert(lease); err != nil {
				return err
			}
		}
		_, err := s.workspace.Mutate(func(state *workspaceFile) (any, error) {
			if lease.Used.Load() {
				if err := s.browsers.Assert(lease); err != nil {
					return nil, err
				}
			}
			saved := state.Secrets[secretKey]
			if saved == nil {
				saved = map[string]string{}
			}
			for key, value := range accepted {
				saved[key] = value
			}
			state.Secrets[secretKey] = saved
			return nil, nil
		})
		return err
	}
	if len(definitions) > 0 {
		initial := Object{}
		for key, value := range secrets {
			initial[key] = value
		}
		if err := updateSecrets(initial); err != nil {
			return Load{}, err
		}
	}
	network := sourceTransport{hosts: stringArray(object(feed["capabilities"])["network"]), base: s.scriptClient.Transport}
	host := s.scriptHost()
	host.Call = func(ctx context.Context, method string, input json.RawMessage) (any, error) {
		params := Object{}
		if err := json.Unmarshal(input, &params); err != nil {
			return nil, err
		}
		switch method {
		case "source.fetch", "source.fetchRss":
			if err := network.checkURL(text(params["url"])); err != nil {
				return nil, err
			}
			started := time.Now()
			data, err := s.browsers.Execute(ctx, Object{"name": "browser.fetch", "input": params}, lease, "")
			if err != nil {
				return nil, err
			}
			if traces != nil {
				response := Object{}
				json.Unmarshal(data, &response)
				body, _ := base64.StdEncoding.DecodeString(text(response["body"]))
				*traces = append(*traces, Object{"durationMs": time.Since(started).Milliseconds(), "request": Object{"method": params["method"], "url": params["url"]}, "response": Object{"body": string(body), "status": response["status"], "statusText": response["statusText"], "url": response["url"], "headers": response["headers"]}})
			}
			return sourceFetchResponse(ctx, method, data)
		case "source.secrets":
			return nil, updateSecrets(params)
		default:
			return s.scriptCall(ctx, method, input)
		}
	}
	input := Object{"sourceId": source.ID, "feedKey": key, "params": params, "secrets": secrets}
	directory := s.Config.Root
	if source.Entry != "" {
		input["entry"] = source.Entry
		directory = filepath.Dir(source.Entry)
	} else {
		input["source"] = source.Definition
	}
	output, err := s.engine.Run(ctx, "load", input, directory, host, &http.Client{Timeout: 60 * time.Second, Transport: network}, parseXML)
	if err != nil {
		return Load{}, scriptError(err)
	}
	if !unchanged(output.Dependencies) {
		return Load{}, fail("ABORTED", "Source dependencies changed while loading")
	}
	if s.catalog.RecordDependencies(source.ID, source.Revision, output.Dependencies) {
		s.noteDependencies()
	}
	for path, hash := range source.Dependencies {
		if fileHash(path) != hash {
			return Load{}, fail("ABORTED", "Source changed while its Feed was loading")
		}
	}
	if lease.Used.Load() {
		if err := s.browsers.Assert(lease); err != nil {
			return Load{}, err
		}
	}
	load, err := finalizeFeedCollection(ctx, output.Collected)
	if err != nil {
		return Load{}, err
	}
	load.Result, err = resolveFeedResult(ctx, feed, feedID, load.Params, load.Result)
	if err != nil {
		return Load{}, err
	}
	return load, nil
}

type sourceTransport struct {
	hosts []string
	base  http.RoundTripper
}

func (t sourceTransport) checkURL(address string) error {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Hostname() == "" {
		return fmt.Errorf("Invalid Feed network URL")
	}
	host := strings.ToLower(parsed.Hostname())
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("Unsupported request protocol")
	}
	allowed := false
	for _, pattern := range t.hosts {
		pattern = strings.TrimSpace(strings.ToLower(pattern))
		if pattern == "*" || pattern == host || (strings.HasPrefix(pattern, "*.") && (strings.HasSuffix(host, pattern[1:]) || host == pattern[2:])) {
			allowed = true
			break
		}
	}
	if !allowed {
		return fmt.Errorf("Feed attempted to access undeclared host %s", host)
	}
	return nil
}
func (t sourceTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if err := t.checkURL(request.URL.String()); err != nil {
		return nil, err
	}
	return t.base.RoundTrip(request)
}
func (s *Server) readCard(ctx context.Context, cardID string) (Object, error) {
	card, ok := s.workspace.Read().Data.LiveCards[cardID]
	if !ok {
		return nil, fail("LIVE_CARD_FAILED", "LiveCard is unavailable")
	}
	definition, pending := s.catalog.ReadFeed(card.FeedID)
	state := Object{"snapshot": nil, "checkedAt": now()}
	if !pending {
		state["definition"] = definition
	}
	entries, err := s.database.GetCache(ctx, "app-card", []string{cardID}, false)
	if err != nil {
		return nil, err
	}
	entry, ok := entries[cardID]
	if !ok {
		return state, nil
	}
	var snapshot Load
	if json.Unmarshal(entry.Value, &snapshot) != nil {
		return state, nil
	}
	if text(snapshot.Result.Feed["id"]) != card.FeedID {
		return state, nil
	}
	feed := definition
	if feed == nil {
		feed = snapshot.Result.Feed
	} else if number(feed["version"]) != number(snapshot.Result.Feed["version"]) {
		return state, nil
	}
	params, err := normalizeFeedParams(ctx, feed, object(card.Patch["params"]))
	if err != nil {
		return nil, err
	}
	if canonical(params) == canonical(snapshot.Params) {
		state["snapshot"] = snapshot
	}
	return state, nil
}
func (s *Server) loadCard(ctx context.Context, cardID string, retain bool) (Object, error) {
	card, ok := s.workspace.Read().Data.LiveCards[cardID]
	if !ok {
		return nil, fail("LIVE_CARD_FAILED", "LiveCard is unavailable")
	}
	sourceID, _, _ := strings.Cut(card.FeedID, ":")
	source, err := s.catalog.Resolve(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if source == nil || source.Feeds[card.FeedID] == nil {
		return s.readCard(ctx, cardID)
	}
	revision := source.Revision
	lease := s.browsers.Capture()
	load, err := s.loadFeed(ctx, card.FeedID, object(card.Patch["params"]), "", lease)
	if err != nil {
		return nil, err
	}
	current, ok := s.workspace.Read().Data.LiveCards[cardID]
	source = s.catalog.Source(sourceID)
	if !ok || current.HistoryScopeID != card.HistoryScopeID || current.FeedID != card.FeedID || current.CreatedAt != card.CreatedAt || canonical(object(current.Patch["params"])) != canonical(object(card.Patch["params"])) || source == nil || source.Revision != revision {
		return nil, fail("ABORTED", "The LiveCard or Feed changed while loading")
	}
	if lease.Used.Load() {
		if err := s.browsers.Assert(lease); err != nil {
			return nil, err
		}
	}
	if !s.Config.Readonly {
		if err := s.database.PutCache(ctx, "app-card", map[string]json.RawMessage{cardID: raw(load)}, 30*86400000); err != nil {
			return nil, err
		}
		if lease.Used.Load() {
			if err := s.browsers.Assert(lease); err != nil {
				return nil, err
			}
		}
		if retain {
			if _, err := s.database.RetainContext(ctx, card.HistoryScopeID, load); err != nil {
				return nil, err
			}
		}
	}
	state := Object{"definition": clone(source.Feeds[card.FeedID]), "snapshot": load, "checkedAt": now()}
	if err := s.browsers.PublishCurrent(lease, Event{Name: "liveCard.changed", Payload: Object{"cardId": cardID, "state": state}}); err != nil {
		return nil, err
	}
	return state, nil
}
func (s *Server) developerFetch(ctx context.Context, input Object) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(number(input["timeoutMs"]))*time.Millisecond)
	defer cancel()
	lease := s.browsers.Capture()
	request := clone(input)
	delete(request, "timeoutMs")
	data, err := s.browsers.Execute(ctx, Object{"name": "browser.fetch", "input": request}, lease, "")
	if err != nil {
		return nil, err
	}
	var result Object
	if err := json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	return result, nil
}
func (s *Server) developerRun(ctx context.Context, input Object) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	started := time.Now()
	feedID := text(input["feedId"])
	sourceID, key, ok := strings.Cut(feedID, ":")
	var source *Source
	if inline := text(input["sourceId"]); inline != "" {
		sourceID, key = inline, feedID
		definition := raw(input["source"])
		output, err := s.engine.Run(ctx, "catalog", Object{"sourceId": sourceID, "source": definition}, s.Config.Root, s.scriptHost(), nil, parseXML)
		if err != nil {
			return nil, scriptError(err)
		}
		var feeds []Object
		if err := json.Unmarshal(output.Value, &feeds); err != nil {
			return nil, err
		}
		secretID := sourceID
		if !boolean(input["useSourceSecrets"]) {
			secretID = "developer:" + sourceID
		}
		source = &Source{ID: sourceID, SecretID: secretID, Definition: definition, Feeds: map[string]Object{}, Dependencies: map[string]string{}}
		for _, feed := range feeds {
			source.Feeds[text(feed["id"])] = feed
		}
		feedID = sourceID + ":" + key
	} else {
		if !ok {
			return nil, invalid("Invalid Feed ID")
		}
		var err error
		source, err = s.catalog.Resolve(ctx, sourceID)
		if err != nil {
			return nil, err
		}
	}
	if source == nil {
		return nil, fail("SOURCE_NOT_FOUND", "Source is unavailable")
	}
	params, err := normalizeFeedParams(ctx, source.Feeds[feedID], object(input["params"]))
	if err != nil {
		return nil, err
	}
	traces := []Object{}
	var debug *[]Object
	if boolean(input["debug"]) {
		debug = &traces
	}
	load, err := s.executeFeed(ctx, source, key, params, s.browsers.Capture(), debug)
	if err != nil {
		return nil, err
	}
	result := Object{"data": load.Result.Items, "execution": Object{"durationMs": time.Since(started).Milliseconds(), "loadedAt": load.LoadedAt, "params": load.Params, "sourceId": sourceID, "feedId": feedID, "feedVersion": load.Result.Feed["version"]}}
	if load.Result.Metadata != nil {
		result["metadata"] = load.Result.Metadata
	}
	if debug != nil {
		result["fetches"] = traces
	}
	return result, nil
}
