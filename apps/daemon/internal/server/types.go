package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"newsnext/server/protocol"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"

	"newsnext/server/internal/feedvalue"
)

type Object = map[string]any
type Error struct {
	Code        string   `json:"code"`
	Message     string   `json:"message"`
	LoginURL    string   `json:"loginUrl,omitempty"`
	Diagnostics []Object `json:"diagnostics,omitempty"`
	RPCCode     int      `json:"-"`
}

func (e *Error) Retryable() bool      { return e.Code == "BROWSER_NETWORK_TRANSIENT" }
func (e *Error) Error() string        { return e.Message }
func fail(code, message string) error { return &Error{Code: code, Message: message, RPCCode: -32000} }
func invalid(message string) error {
	return &Error{Code: "INVALID_PARAMS", Message: message, RPCCode: -32602}
}
func errorValue(err error) *Error {
	if errors.Is(err, context.Canceled) {
		return &Error{Code: "ABORTED", Message: "Request was cancelled", RPCCode: -32000}
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return &Error{Code: "TIMEOUT", Message: "Request timed out", RPCCode: -32000}
	}
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return &Error{Code: "ACTION_EXECUTION_FAILED", Message: err.Error(), RPCCode: -32000}
}
func text(value any) string { result, _ := value.(string); return result }
func object(value any) Object {
	if raw, ok := value.(json.RawMessage); ok {
		var result Object
		if json.Unmarshal(raw, &result) == nil && result != nil {
			return result
		}
	}
	result, _ := value.(map[string]any)
	if result == nil {
		return Object{}
	}
	return result
}
func array(value any) []any {
	if raw, ok := value.(json.RawMessage); ok {
		var result []any
		if json.Unmarshal(raw, &result) == nil && result != nil {
			return result
		}
	}
	result, _ := value.([]any)
	if result == nil {
		return []any{}
	}
	return result
}
func stringArray(value any) []string {
	if result, ok := value.([]string); ok {
		return result
	}
	result := []string{}
	for _, item := range array(value) {
		result = append(result, text(item))
	}
	return result
}
func number(value any) float64 { return feedvalue.Number(value) }
func boolean(value any) bool   { result, _ := value.(bool); return result }
func now() int64               { return time.Now().UnixMilli() }
func jsonValue(value any) Object {
	b, _ := json.Marshal(value)
	result := Object{}
	json.Unmarshal(b, &result)
	return result
}
func raw(value any) json.RawMessage { b, _ := marshal(value); return b }
func marshal(value any) ([]byte, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(out.Bytes(), []byte("\n")), nil
}
func clone[T any](value T) T {
	b, _ := marshal(value)
	var result T
	json.Unmarshal(b, &result)
	return result
}
func id() string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, 16)
	for i := range b {
		for {
			var n [1]byte
			if _, err := rand.Read(n[:]); err != nil {
				panic(err)
			}
			if n[0] < 248 {
				b[i] = alphabet[int(n[0])%len(alphabet)]
				break
			}
		}
	}
	return string(b)
}
func canonical(value any) string {
	var out strings.Builder
	writeCanonical(&out, value)
	return out.String()
}

func writeCanonical(out *strings.Builder, value any) {
	switch value := value.(type) {
	case nil:
		out.WriteString("null")
		return
	case string:
		out.Grow(len(value) + 2)
		out.WriteByte('"')
		for _, r := range value {
			switch r {
			case '"':
				out.WriteString(`\"`)
			case '\\':
				out.WriteString(`\\`)
			case '\b':
				out.WriteString(`\b`)
			case '\f':
				out.WriteString(`\f`)
			case '\n':
				out.WriteString(`\n`)
			case '\r':
				out.WriteString(`\r`)
			case '\t':
				out.WriteString(`\t`)
			default:
				if r < 32 {
					fmt.Fprintf(out, `\u%04x`, r)
				} else {
					out.WriteRune(r)
				}
			}
		}
		out.WriteByte('"')
	case bool:
		out.WriteString(strconv.FormatBool(value))
	case json.RawMessage:
		var parsed any
		if json.Unmarshal(value, &parsed) != nil {
			out.WriteString("null")
			return
		}
		writeCanonical(out, parsed)
	case map[string]any:
		keys := make([]string, 0, len(value))
		for key := range value {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		out.WriteByte('{')
		for i, key := range keys {
			if i > 0 {
				out.WriteByte(',')
			}
			writeCanonical(out, key)
			out.WriteByte(':')
			writeCanonical(out, value[key])
		}
		out.WriteByte('}')
	case []any:
		out.WriteByte('[')
		for i, item := range value {
			if i > 0 {
				out.WriteByte(',')
			}
			writeCanonical(out, item)
		}
		out.WriteByte(']')
	case float64:
		if math.IsNaN(value) || math.IsInf(value, 0) {
			panic("Non-finite JSON number")
		}
		if value == 0 {
			out.WriteByte('0')
			return
		}
		format := byte('f')
		if math.Abs(value) < 1e-5 || math.Abs(value) >= 1e21 {
			format = 'e'
		}
		s := strconv.FormatFloat(value, format, -1, 64)
		for _, sign := range []string{"e-", "e+"} {
			if prefix, exponent, ok := strings.Cut(s, sign); ok {
				exponent = strings.TrimLeft(exponent, "0")
				if exponent == "" {
					exponent = "0"
				}
				s = prefix + sign + exponent
			}
		}
		out.WriteString(s)
	default:
		b, err := marshal(value)
		if err != nil {
			panic(err)
		}
		var parsed any
		json.Unmarshal(b, &parsed)
		writeCanonical(out, parsed)
	}
}
func fingerprintBytes(domain string, value any) []byte {
	var out strings.Builder
	out.WriteString(domain)
	out.WriteByte(0)
	writeCanonical(&out, value)
	sum := sha256.Sum256([]byte(out.String()))
	return sum[:]
}
func fingerprint(domain string, value any) string {
	return hex.EncodeToString(fingerprintBytes(domain, value))
}
func requestKey(scope, feed string, params any) string {
	return "request:" + fingerprint("feed-request", []any{scope, feed, params})
}
func checkInteger(value any, min, max int64) error {
	switch value.(type) {
	case float64, int, int64, json.Number:
	default:
		return invalid("Expected a number")
	}
	n := number(value)
	if n != math.Trunc(n) || n < float64(min) || n > float64(max) {
		return invalid(fmt.Sprintf("Expected integer between %d and %d", min, max))
	}
	return nil
}

type BoardAutoCollection struct {
	Enabled    bool  `json:"enabled"`
	IntervalMs int64 `json:"intervalMs"`
}

type Board struct {
	AutoCollection *BoardAutoCollection `json:"autoCollection,omitempty"`
	Color          string               `json:"color"`
	CreatedAt      int64                `json:"createdAt"`
	Layer          string               `json:"layer"`
	Name           string               `json:"name"`
	Now            struct {
		LiveCards []string `json:"liveCards"`
	} `json:"nowLayer"`
	Next struct {
		LiveWidgets []string `json:"liveWidgets"`
	} `json:"nextLayer"`
}
type Card struct {
	BrowserConnectionID string `json:"browserConnectionId,omitempty"`
	HistoryScopeID      string `json:"historyScopeId"`
	FeedID              string `json:"feedId"`
	Source              Object `json:"source"`
	Metadata            Object `json:"metadata,omitempty"`
	Patch               Object `json:"patch"`
	CreatedAt           int64  `json:"createdAt"`
}
type Widget struct {
	BrowserConnectionID string `json:"browserConnectionId,omitempty"`
	Patch               Object `json:"patch,omitempty"`
	CreatedAt           int64  `json:"createdAt"`
	Layout              struct {
		Height int `json:"height"`
		Width  int `json:"width"`
	} `json:"layout"`
	WidgetID string `json:"widgetId"`
}

const applicationDataVersion = 15

type ApplicationData struct {
	Version     int               `json:"version"`
	BoardOrder  []string          `json:"boardOrder"`
	Boards      map[string]Board  `json:"boards"`
	LiveCards   map[string]Card   `json:"liveCards"`
	LiveWidgets map[string]Widget `json:"liveWidgets"`
}
type State struct {
	Revision uint64          `json:"revision"`
	Data     ApplicationData `json:"data"`
	Settings Object          `json:"settings"`
}
type settingsState struct {
	Revision uint64 `json:"revision"`
	Settings Object `json:"settings"`
}

func (s State) settingsState() settingsState {
	return settingsState{Revision: s.Revision, Settings: s.Settings}
}

type workspaceFile struct {
	Proxy     protocol.ProxySettings `json:"proxy,omitzero"`
	Retention storageRetention       `json:"retention,omitzero"`
	State
	Web     webConfig        `json:"web"`
	Browser browserSelection `json:"browser"`
}
type Event struct {
	Name       string `json:"name"`
	Payload    any    `json:"payload"`
	skipStream string
}
type FeedResult struct {
	DefaultedFields []string          `json:"defaultedFields,omitempty"`
	Feed            Object            `json:"feed"`
	Items           []json.RawMessage `json:"items"`
	Metadata        Object            `json:"metadata,omitempty"`
}
type Load struct {
	Params         Object     `json:"params"`
	Result         FeedResult `json:"result"`
	FetchedAt      int64      `json:"fetchedAt"`
	LoadedAt       int64      `json:"loadedAt"`
	FetchProtected bool       `json:"fetchProtected"`
}
