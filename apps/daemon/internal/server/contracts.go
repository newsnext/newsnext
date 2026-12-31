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

// SDK helpers point to an existing RPC. Only built-in Actions register a
// new RPC using their own input and result schemas.
type methodDescriptor struct {
	Name, Kind, Description              string
	Args, ViewArgs, Example, Result, RPC string
	Errors                               map[string]string
	Input                                Object `json:"inputSchema"`
	Output                               Object `json:"outputSchema"`
}
type contractSet struct {
	SDK                 []methodDescriptor `json:"sdk"`
	Version             string             `json:"version"`
	ProtocolVersion     int                `json:"protocolVersion"`
	Defaults            Object             `json:"defaults"`
	Environments        map[string]Object  `json:"environments"`
	WidgetLoaderActions []string           `json:"widgetLoaderActions"`
	WidgetViewActions   []string           `json:"widgetViewActions"`
	Schemas             map[string]Object  `json:"schemas"`
	Shared              Object             `json:"$defs"`
}

var contracts contractSet
var builtinMethods = map[string]*methodDescriptor{}
var initializeContracts = sync.OnceValue(loadContracts)
var schemas = map[string]*jsonschema.Schema{}

const sharedSchemaURN = "urn:newsnext:shared"

// Go's \S only excludes ASCII whitespace. Match the SDK's JavaScript
// whitespace set for the nonBlank pattern, including BOM and line separators.
type nonBlankPattern struct{}

func (nonBlankPattern) String() string { return `\S` }
func (nonBlankPattern) MatchString(s string) bool {
	return strings.TrimLeftFunc(s, feedvalue.Whitespace) != ""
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
	for i := range contracts.SDK {
		method := &contracts.SDK[i]
		if method.RPC != "" {
			continue
		}
		key := "rpc." + method.Name
		if _, exists := contracts.Schemas[key]; exists {
			return fmt.Errorf("duplicate RPC method %q", method.Name)
		}
		builtinMethods[method.Name] = method
		contracts.Schemas[key] = method.Input
	}
	for key, value := range contracts.Schemas {
		var schema *jsonschema.Schema
		var err error
		// Compile a shared definition directly so all its callers reuse one validator.
		if ref, ok := value["$ref"].(string); ok && len(value) == 1 {
			schema, err = compiler.Compile(ref)
		} else {
			schema, err = compileSchema(compiler, key, value)
		}
		if err != nil {
			return fmt.Errorf("%s: %w", key, err)
		}
		schemas[key] = schema
	}
	// Expose standalone schemas for discovery. Only inputs need runtime validators.
	inlineShared(contracts.Shared, contracts.Shared)
	checkLoaderItem = buildItemCheck("", object(contracts.Shared["newsItem"]))
	for i := range contracts.SDK {
		method := &contracts.SDK[i]
		method.Input = inlineShared(method.Input, contracts.Shared).(Object)
		if method.Output != nil {
			method.Output = inlineShared(method.Output, contracts.Shared).(Object)
		}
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

// Only typed Go inputs need conversion to their JSON representation.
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
