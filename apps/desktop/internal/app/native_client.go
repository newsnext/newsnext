package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/MoeForge/moego/json"
)

type nativeRPC struct{ backend, token string }

func (r nativeRPC) request(ctx context.Context, path, method string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, r.backend+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+r.token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-NewsNext-Client", "web")
	// The session was issued to the owned desktop process, never a LAN browser.
	return http.DefaultClient.Do(req)
}
func (r nativeRPC) call(ctx context.Context, method string, params any, target any) error {
	timeout := 30 * time.Second
	if method == "app.cleanStorage" || method == "app.compactStorage" {
		timeout = 10 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	data, err := json.Marshal(map[string]any{"method": method, "params": params})
	if err != nil {
		return err
	}
	path := "/api/rpc"
	if method == "app.importData" {
		path = "/api/data/import"
	}
	res, err := r.request(ctx, path, http.MethodPost, bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	var frame struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(&frame); err != nil {
		return err
	}
	if frame.Error != nil {
		return errors.New(frame.Error.Message)
	}
	if res.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	if target != nil {
		return json.Unmarshal(frame.Result, target)
	}
	return nil
}
