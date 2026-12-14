package server

import "strings"

type requestFields struct{ required, optional string }

func checkFields(input Object, fields requestFields) error {
	allowed := map[string]bool{}
	for _, key := range strings.Fields(fields.required) {
		allowed[key] = true
		if _, ok := input[key]; !ok {
			return invalid("Missing request field: " + key)
		}
	}
	for _, key := range strings.Fields(fields.optional) {
		allowed[key] = true
	}
	for key := range input {
		if !allowed[key] {
			return invalid("Unknown request field: " + key)
		}
	}
	return nil
}
func validateRequest(method string, input Object) error {
	if err := initializeContracts(); err != nil {
		return err
	}
	if schemas["rpc."+method] == nil {
		return &Error{Code: "METHOD_NOT_FOUND", Message: "Unknown method '" + method + "'", RPCCode: -32601}
	}
	if err := validate("rpc."+method, jsonValueForSchema(input)); err != nil {
		return err
	}
	if input["from"] != nil && input["to"] != nil && number(input["from"]) > number(input["to"]) {
		return invalid("from must not exceed to")
	}
	return nil
}
func validateHistory(input Object) error {
	if err := validateRequest("history.query", input); err != nil {
		return err
	}
	if input["type"] == "compare" && number(input["before"]) > number(input["after"]) {
		return invalid("before must not exceed after")
	}
	return nil
}
