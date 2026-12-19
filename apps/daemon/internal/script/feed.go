package script

import (
	"errors"

	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/engine"
)

// Capture the terminal VM result once; validation continues in Go without returning to JS.
func captureFeedResult(rt *moejs.Runtime, value moejs.Value) (Object, error) {
	decoded, err := rt.ToGo(value)
	if err != nil {
		return nil, feedCaptureError(rt, err)
	}
	output, _ := decoded.(Object)
	// An explicit null is invalid. A missing or undefined metadata field
	// is equivalent to omitting it, including for custom JS getters.
	if metadata, present := output["metadata"]; present && metadata == nil {
		original, err := rt.Get(value, "metadata")
		if err != nil {
			return nil, feedCaptureError(rt, err)
		}
		if original.IsUndefined() {
			delete(output, "metadata")
		}
	}
	return output, nil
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
