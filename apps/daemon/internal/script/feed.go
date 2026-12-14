package script

import (
	"errors"
	"fmt"

	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/engine"
)

// Capture the terminal VM result once; validation continues in Go without returning to JS.
func captureFeedResult(rt *moejs.Runtime, value moejs.Value) (Object, error) {
	decoded, err := rt.ToGo(value)
	if err != nil {
		return nil, feedCaptureError(rt, err)
	}
	collected, ok := decoded.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("Expected a Feed collection result")
	}
	if output, ok := collected["result"].(map[string]any); ok {
		original, err := rt.Get(value, "result")
		if err != nil {
			return nil, err
		}
		metadata, err := rt.Get(original, "metadata")
		if err != nil {
			return nil, err
		}
		if metadata.IsUndefined() {
			delete(output, "metadata")
		}
	}
	return collected, nil
}

func feedCaptureError(rt *moejs.Runtime, err error) error {
	var exception *engine.Exception
	if !errors.As(err, &exception) {
		return err
	}
	failure := &Error{Code: "JAVASCRIPT_FAILED", Message: err.Error()}
	for key, target := range map[string]*string{"code": &failure.Code, "message": &failure.Message, "loginUrl": &failure.LoginURL} {
		if value, readErr := rt.Get(exception.Value, key); readErr == nil && value.IsString() {
			*target = value.String()
		}
	}
	return failure
}
