package script

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"

	"newsnext/server/internal/requestpolicy"
)

type scriptFetchTransport struct {
	fetch requestpolicy.Fetch
}

const policyHeader = "X-NewsNext-Fetch-Policy"

func (t scriptFetchTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	reject := func(err error) (*http.Response, error) {
		if request.Body != nil {
			request.Body.Close()
		}
		return nil, err
	}
	if t.fetch == nil {
		return reject(errors.New("Host fetch is unavailable"))
	}
	// Only the manifest can choose a transport.
	request = request.Clone(request.Context())
	options, err := parseFetchPolicy(request.Header.Get(policyHeader))
	if err != nil {
		return reject(err)
	}
	for name := range request.Header {
		if strings.HasPrefix(strings.ToLower(name), "x-newsnext-") {
			delete(request.Header, name)
		}
	}
	response, err := t.fetch(request, options)
	if err == nil {
		response.Header.Del("X-NewsNext-Error")
		return response, nil
	}
	var failure *Error
	if errors.Is(err, context.DeadlineExceeded) && request.Context().Err() == nil {
		failure = &Error{Code: "TIMEOUT", Message: "Request timed out"}
	} else if !errors.As(err, &failure) {
		return nil, err
	}
	encoded, _ := json.Marshal(failure)
	return &http.Response{StatusCode: 200, Status: "200 OK", Header: http.Header{"X-Newsnext-Error": []string{string(encoded)}}, Body: http.NoBody, Request: request}, nil
}

func parseFetchPolicy(header string) (requestpolicy.Options, error) {
	var options requestpolicy.Options
	ms, count, ok := strings.Cut(header, ",")
	timeout, err := strconv.ParseUint(ms, 10, 31)
	if !ok || err != nil {
		return options, errors.New("Invalid fetch policy")
	}
	options.Timeout = time.Duration(timeout) * time.Millisecond
	if count != "" {
		n, err := strconv.ParseUint(count, 10, 31)
		if err != nil || n > requestpolicy.MaxRetries {
			return options, errors.New("Invalid fetch policy")
		}
		retries := int(n)
		options.Retry = &retries
	}
	return options, nil
}
