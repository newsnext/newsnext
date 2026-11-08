package script

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

type scriptFetchTransport struct {
	native http.RoundTripper
	host   Host
}

func (t scriptFetchTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.Header.Get("X-NewsNext-Transport") != "browser" {
		if t.native == nil {
			return nil, errors.New("Native fetch is unavailable")
		}
		return t.native.RoundTrip(request)
	}
	if t.host.Fetch == nil {
		return nil, errors.New("Browser fetch is unavailable")
	}
	request = request.Clone(request.Context())
	request.Header.Del("X-NewsNext-Transport")
	rss := request.Header.Get("X-NewsNext-Format") == "rss"
	request.Header.Del("X-NewsNext-Format")
	response, err := t.host.Fetch(request)
	var failure *Error
	if errors.As(err, &failure) {
		encoded, _ := json.Marshal(failure)
		return &http.Response{StatusCode: 200, Status: "200 OK", Header: http.Header{"X-Newsnext-Error": []string{string(encoded)}}, Body: http.NoBody, Request: request}, nil
	}
	if err != nil || !rss || response.StatusCode < 200 || response.StatusCode >= 300 {
		return response, err
	}
	defer response.Body.Close()
	if t.host.RSS == nil {
		return nil, errors.New("RSS parsing is unavailable")
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, (16<<20)+1))
	if err != nil {
		return nil, err
	}
	if len(body) > 16<<20 {
		return nil, errors.New("RSS feed exceeds 16 MiB")
	}
	value, err := t.host.RSS(request.Context(), body)
	if err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	result := *response
	result.Header = response.Header.Clone()
	result.Header.Set("Content-Type", "application/json")
	result.Header.Del("Content-Encoding")
	result.Header.Del("Content-Length")
	result.Body = io.NopCloser(bytes.NewReader(encoded))
	result.ContentLength = int64(len(encoded))
	return &result, nil
}
