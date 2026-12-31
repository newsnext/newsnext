package server

// Pass the validated JSON representation through to the handler, including
// when a Go caller supplied a typed slice instead of a decoded JSON array.
func validateRequest(method string, params Object) (Object, error) {
	if err := initializeContracts(); err != nil {
		return nil, err
	}
	schema := schemas["rpc."+method]
	if schema == nil {
		return nil, &Error{Code: "METHOD_NOT_FOUND", Message: "Unknown method '" + method + "'", RPCCode: -32601}
	}
	value := schemaInput(params)
	if err := schema.Validate(value); err != nil {
		return nil, invalidInput(err, builtinMethods[method])
	}
	input := object(value)
	if input["from"] != nil && input["to"] != nil && number(input["from"]) > number(input["to"]) {
		return nil, invalid("from must not exceed to")
	}
	return input, nil
}
