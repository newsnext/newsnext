package server

import (
	"bytes"
	"io"
	"net/http"
	"net/url"
)

func testHTTPResponse(address string, status int, body []byte) *http.Response {
	u, _ := url.Parse(address)
	return &http.Response{StatusCode: status, Status: http.StatusText(status), Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(body)), Request: &http.Request{URL: u, Response: &http.Response{StatusCode: 302}}}
}
