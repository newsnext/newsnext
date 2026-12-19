package script

import (
	"errors"
	"net/http"

	"github.com/MoeForge/moego/json"
)

type scriptFetchTransport struct {
	native     http.RoundTripper
	host       Host
	sourceLoad bool
}

func (t scriptFetchTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if !t.sourceLoad && request.Header.Get("X-NewsNext-Transport") != "extension.fetch" {
		if t.native == nil {
			return nil, errors.New("Native fetch is unavailable")
		}
		return t.native.RoundTrip(request)
	}
	if t.host.Fetch == nil {
		return nil, errors.New("Host fetch is unavailable")
	}
	request = request.Clone(request.Context())
	request.Header.Del("X-NewsNext-Transport")
	response, err := t.host.Fetch(request)
	if err != nil && response != nil && response.Body != nil {
		response.Body.Close()
	}
	var failure *Error
	if errors.As(err, &failure) {
		encoded, _ := json.Marshal(failure)
		return &http.Response{StatusCode: 200, Status: "200 OK", Header: http.Header{"X-Newsnext-Error": []string{string(encoded)}}, Body: http.NoBody, Request: request}, nil
	}
	if err != nil {
		return nil, err
	}
	if response == nil {
		return nil, errors.New("Host fetch returned no response")
	}
	if response.Body == nil {
		response.Body = http.NoBody
	}
	return response, nil
}

// Feed executions send every request through their host network policy.
func scriptHTTPClient(client *http.Client, host Host, sourceLoad bool) *http.Client {
	if sourceLoad || host.Fetch != nil {
		var native http.RoundTripper
		if client != nil {
			native = client.Transport
			if native == nil {
				native = http.DefaultTransport
			}
		}
		configured := http.Client{}
		if client != nil {
			configured = *client
		}
		configured.Transport = scriptFetchTransport{native: native, host: host, sourceLoad: sourceLoad}
		client = &configured
	}
	return client
}
