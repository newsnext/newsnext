package server

import (
	"net/url"
	"strings"

	"github.com/MoeForge/moego/regexp"
)

var httpToken = regexp.MustCompile("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")

func validateBrowserFetch(input Object) error {
	u, err := url.Parse(text(input["url"]))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return invalid("Fetch URL must be HTTP(S) without embedded credentials")
	}
	method := strings.ToUpper(text(input["method"]))
	if !httpToken.MatchString(method) || method == "CONNECT" || method == "TRACE" || method == "TRACK" {
		return invalid("Fetch method is invalid or unsupported")
	}
	headers := array(input["headers"])
	if len(headers) > 128 {
		return invalid("Too many request headers")
	}
	for _, value := range headers {
		pair := array(value)
		if len(pair) != 2 {
			return invalid("Invalid request header")
		}
		name, ok := pair[0].(string)
		content, valid := pair[1].(string)
		if !ok || !valid || !httpToken.MatchString(name) || strings.ContainsAny(content, "\r\n") {
			return invalid("Invalid request header")
		}
		if strings.EqualFold(name, "cookie") || strings.HasPrefix(strings.ToLower(name), "x-newsnext-") {
			return invalid("Browser-managed or reserved header")
		}
	}
	if input["render"] != nil {
		if _, ok := input["credentials"]; ok {
			return invalid("Render does not accept credentials")
		}
	} else {
		switch text(input["credentials"]) {
		case "include", "omit", "same-origin":
		default:
			return invalid("Invalid fetch credentials")
		}
	}
	switch text(input["redirect"]) {
	case "follow", "manual", "error":
	default:
		return invalid("Invalid fetch redirect")
	}
	return nil
}
