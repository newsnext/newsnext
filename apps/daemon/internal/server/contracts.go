package server

import (
	"bytes"
	_ "embed"
	"fmt"
	"sync"

	"github.com/MoeForge/moego/json"
	"github.com/santhosh-tekuri/jsonschema/v6"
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
	Version                     string             `json:"version"`
	ProtocolVersion             int                `json:"protocolVersion"`
	Defaults                    Object             `json:"defaults"`
	AppearanceDefaultsOnMissing []string           `json:"appearanceDefaultsOnMissing"`
	Environments                map[string]Object  `json:"environments"`
	Actions                     []ActionDescriptor `json:"actions"`
	WidgetQueries               []string           `json:"widgetQueries"`
	Schemas                     map[string]Object  `json:"schemas"`
}

var contracts contractSet
var schemaOnce sync.Once
var schemaFailure error
var schemas = map[string]*jsonschema.Schema{}

func initializeContracts() error {
	schemaOnce.Do(func() {
		if err := json.Unmarshal(contractJSON, &contracts); err != nil {
			schemaFailure = err
			return
		}
		definitions := map[string]Object{}
		for key, value := range contracts.Schemas {
			definitions[key] = value
		}
		for i := range contracts.Actions {
			action := &contracts.Actions[i]
			definitions[action.Name+".input"] = action.Input
			definitions[action.Name+".output"] = action.Output
		}
		for key, value := range definitions {
			schema, err := compileContract(key, value)
			if err != nil {
				schemaFailure = fmt.Errorf("%s: %w", key, err)
				return
			}
			schemas[key] = schema
		}
	})
	return schemaFailure
}
func compileContract(key string, value Object) (*jsonschema.Schema, error) {
	compiler := jsonschema.NewCompiler()
	compiler.DefaultDraft(jsonschema.Draft2020)
	// Contracts are self-contained. Never follow external references from installed code.
	compiler.UseLoader(jsonschema.SchemeURLLoader{})
	b, err := json.Marshal(modernSchema(value))
	if err != nil {
		return nil, err
	}
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	urn := "urn:newsnext:" + key
	if err := compiler.AddResource(urn, document); err != nil {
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
func modernSchema(value any) any {
	switch value := value.(type) {
	case []any:
		result := make([]any, len(value))
		for index, child := range value {
			result[index] = modernSchema(child)
		}
		return result
	case map[string]any:
		result := Object{}
		for key, child := range value {
			if key == "enum" || key == "const" || key == "default" || key == "examples" {
				result[key] = child
			} else {
				result[key] = modernSchema(child)
			}
		}
		if tuple, ok := value["items"].([]any); ok {
			result["prefixItems"] = modernSchema(tuple)
			result["items"] = true
			if additional, present := value["additionalItems"]; present {
				result["items"] = additional
			}
			delete(result, "additionalItems")
		}
		return result
	}
	return value
}
