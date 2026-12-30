package server

import (
	_ "embed"
	"fmt"
	"strings"
	"sync"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"
	"github.com/santhosh-tekuri/jsonschema/v6"

	"newsnext/server/internal/feedvalue"
)

//go:embed contracts.gen.json
var contractJSON []byte

type ActionDescriptor struct {
	PluginID    string `json:"pluginId,omitempty"`
	Name        string `json:"name"`
	Kind        string `json:"kind"`
	Description string `json:"description"`
	Input       Object `json:"inputSchema"`
	Output      Object `json:"outputSchema"`
}
type contractSet struct {
	Version         string             `json:"version"`
	ProtocolVersion int                `json:"protocolVersion"`
	Defaults        Object             `json:"defaults"`
	Environments    map[string]Object  `json:"environments"`
	Actions         []ActionDescriptor `json:"actions"`
	WidgetQueries   []string           `json:"widgetQueries"`
	Schemas         map[string]Object  `json:"schemas"`
	Shared          Object             `json:"$defs"`
}

var contracts contractSet
var schemaOnce sync.Once
var schemaFailure error
var schemas = map[string]*jsonschema.Schema{}

const sharedSchemaURN = "urn:newsnext:shared"

// Go's \S only excludes ASCII whitespace. Match the SDK's JavaScript
// whitespace set for the nonBlank pattern, including BOM and line separators.
type nonBlankPattern struct{}

func (nonBlankPattern) String() string { return `\S` }
func (nonBlankPattern) MatchString(s string) bool {
	return strings.TrimLeftFunc(s, feedvalue.Whitespace) != ""
}

func initializeContracts() error {
	schemaOnce.Do(func() { schemaFailure = loadContracts() })
	return schemaFailure
}

func loadContracts() error {
	if err := json.Unmarshal(contractJSON, &contracts); err != nil {
		return err
	}
	compiler := newContractCompiler()
	compiler.UseRegexpEngine(func(pattern string) (jsonschema.Regexp, error) {
		if pattern == (nonBlankPattern{}).String() {
			return nonBlankPattern{}, nil
		}
		return regexp.Compile(pattern)
	})
	if err := compiler.AddResource(sharedSchemaURN, Object{"$defs": contracts.Shared}); err != nil {
		return err
	}
	item, err := compiler.Compile(sharedSchemaURN + "#/$defs/newsItem")
	if err != nil {
		return err
	}
	schemas["feed.loaderItem"] = item
	for key, value := range contracts.Schemas {
		if err := registerContract(compiler, key, value); err != nil {
			return err
		}
	}
	for i := range contracts.Actions {
		action := &contracts.Actions[i]
		if err := registerContract(compiler, action.Name+".input", action.Input); err != nil {
			return err
		}
		if err := registerContract(compiler, action.Name+".output", action.Output); err != nil {
			return err
		}
	}
	// Expand public descriptors only after every contract has compiled with
	// its original references to the shared definitions.
	inlineShared(contracts.Shared, contracts.Shared)
	checkLoaderItem = buildItemCheck("", object(contracts.Shared["newsItem"]))
	for i := range contracts.Actions {
		action := &contracts.Actions[i]
		action.Input = inlineShared(action.Input, contracts.Shared).(Object)
		action.Output = inlineShared(action.Output, contracts.Shared).(Object)
	}
	return nil
}

// Restore the SDK's standalone Action descriptors. Only the generator's
// whole-object references are aliases. Local pointers remain unchanged.
func inlineShared(value any, shared Object) any {
	switch v := value.(type) {
	case Object:
		if key, ok := strings.CutPrefix(text(v["$ref"]), sharedSchemaURN+"#/$defs/"); ok && len(v) == 1 {
			if def, ok := shared[key].(Object); ok {
				return def
			}
		}
		for key, child := range v {
			switch key {
			case "enum", "const", "default", "examples":
				continue
			}
			v[key] = inlineShared(child, shared)
		}
	case []any:
		for i, child := range v {
			v[i] = inlineShared(child, shared)
		}
	}
	return value
}

func newContractCompiler() *jsonschema.Compiler {
	compiler := jsonschema.NewCompiler()
	compiler.DefaultDraft(jsonschema.Draft2020)
	// Never fetch external references. Each Plugin schema gets its own compiler.
	compiler.UseLoader(jsonschema.SchemeURLLoader{})
	return compiler
}

func registerContract(compiler *jsonschema.Compiler, key string, value Object) error {
	schema, err := compileSchema(compiler, key, value)
	if err != nil {
		return fmt.Errorf("%s: %w", key, err)
	}
	schemas[key] = schema
	return nil
}

// Installed Plugin schemas never share the built-in resource registry.
func compileContract(key string, value Object) (*jsonschema.Schema, error) {
	return compileSchema(newContractCompiler(), key, value)
}

func compileSchema(compiler *jsonschema.Compiler, key string, value Object) (*jsonschema.Schema, error) {
	urn := "urn:newsnext:" + key
	if err := compiler.AddResource(urn, value); err != nil {
		return nil, err
	}
	return compiler.Compile(urn)
}

func validate(name string, value any) error {
	if err := initializeContracts(); err != nil {
		return err
	}
	schema := schemas[name]
	if schema == nil {
		return fmt.Errorf("Unknown schema %s", name)
	}
	if err := schema.Validate(value); err != nil {
		return invalid(err.Error())
	}
	return nil
}

// RPC and dynamic Action inputs are usually decoded JSON already. Project
// typed Go values to the wire representation only when necessary.
func schemaInput(value any) any {
	if plainJSON(value, 0) {
		return value
	}
	return jsonValueForSchema(value)
}

func jsonValueForSchema(value any) any {
	var result any
	json.Unmarshal(raw(value), &result)
	return result
}

// Only handle ordinary JSON data. Let the encoder handle custom types,
// unusually deep data and cycles on the normal validation path.
func plainJSON(value any, depth int) bool {
	if depth > 32 {
		return false
	}
	switch v := value.(type) {
	case nil, string, bool:
		return true
	case Object:
		if v == nil {
			return false
		}
		for _, child := range v {
			if !plainJSON(child, depth+1) {
				return false
			}
		}
	case []any:
		if v == nil {
			return false
		}
		for _, child := range v {
			if !plainJSON(child, depth+1) {
				return false
			}
		}
	default:
		return feedvalue.IsFiniteNumber(v)
	}
	return true
}
