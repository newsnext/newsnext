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
	Origin      string `json:"origin"`
	PluginID    string `json:"pluginId,omitempty"`
	PluginName  string `json:"pluginName,omitempty"`
	directory   string
	importRoot  string
	network     []feedNetworkRule
	execRules   []any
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
			action.Origin = "builtin"
			definitions[action.Name+".input"] = action.Input
			definitions[action.Name+".output"] = action.Output
		}
		for key, value := range definitions {
			compiler := jsonschema.NewCompiler()
			compiler.DefaultDraft(jsonschema.Draft2020)
			b, _ := json.Marshal(modernSchema(value))
			document, err := jsonschema.UnmarshalJSON(bytes.NewReader(b))
			if err == nil {
				err = compiler.AddResource("urn:newsnext:"+key, document)
			}
			if err != nil {
				schemaFailure = err
				return
			}
			schema, err := compiler.Compile("urn:newsnext:" + key)
			if err != nil {
				schemaFailure = fmt.Errorf("%s: %w", key, err)
				return
			}
			schemas[key] = schema
		}
	})
	return schemaFailure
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
func validateJSONSchema(definition Object, value any) error {
	compiler := jsonschema.NewCompiler()
	if err := compiler.AddResource("urn:newsnext:local", modernSchema(definition)); err != nil {
		return err
	}
	schema, err := compiler.Compile("urn:newsnext:local")
	if err != nil {
		return err
	}
	return schema.Validate(value)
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
