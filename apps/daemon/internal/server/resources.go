package server

import (
	"bytes"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

var appBoardRoute = regexp.MustCompile(`^/board/[^/]+/?$`)
var hashedAsset = regexp.MustCompile(`-[\w-]{8}\.[^/.]+$`)

func resourceType(path string) string {
	switch filepath.Ext(path) {
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	}
	value := mime.TypeByExtension(filepath.Ext(path))
	if value == "" {
		return "application/octet-stream"
	}
	return value
}
func acceptedEncodings(header string) []string {
	if header == "" {
		return []string{"identity"}
	}
	quality := map[string]float64{}
	for _, part := range strings.Split(strings.ToLower(header), ",") {
		parts := strings.Split(strings.TrimSpace(part), ";")
		q := 1.0
		for _, p := range parts[1:] {
			if strings.HasPrefix(strings.TrimSpace(p), "q=") {
				var err error
				q, err = strconv.ParseFloat(strings.TrimPrefix(strings.TrimSpace(p), "q="), 64)
				if err != nil || q < 0 || q > 1 {
					q = 0
				}
			}
		}
		quality[parts[0]] = q
	}
	choices := []string{"br", "gzip"}
	if _, ok := quality["identity"]; ok {
		choices = append(choices, "identity")
	}
	q := func(name string) float64 {
		if value, ok := quality[name]; ok {
			return value
		}
		return quality["*"]
	}
	sort.SliceStable(choices, func(a, b int) bool { return q(choices[a]) > q(choices[b]) })
	result := []string{}
	for _, name := range choices {
		if q(name) > 0 {
			result = append(result, name)
		}
	}
	if _, ok := quality["identity"]; !ok {
		if value, exists := quality["*"]; !exists || value != 0 {
			result = append(result, "identity")
		}
	}
	return result
}
func rewriteWidgetHTML(body []byte) ([]byte, error) {
	tokenizer := html.NewTokenizer(bytes.NewReader(body))
	result := bytes.Buffer{}
	linked := false
	for {
		kind := tokenizer.Next()
		if kind == html.ErrorToken {
			if tokenizer.Err() == io.EOF {
				return result.Bytes(), nil
			}
			return nil, tokenizer.Err()
		}
		if kind == html.StartTagToken || kind == html.SelfClosingTagToken {
			token := tokenizer.Token()
			if token.Data == "link" {
				for _, attribute := range token.Attr {
					if attribute.Key == "href" && attribute.Val == "/widgets/newsnext.css" {
						linked = true
					}
				}
			}
		}
		if kind == html.EndTagToken {
			name, _ := tokenizer.TagName()
			if string(name) == "head" {
				if !linked {
					result.WriteString(`<link rel="stylesheet" href="/widgets/newsnext.css">`)
				}
				result.WriteString(`<script src="/widgets/theme.js"></script>`)
			}
		}
		result.Write(tokenizer.Raw())
	}
}
func (w *webServer) resource(response http.ResponseWriter, request *http.Request, origin string) {
	if request.Method != "GET" && request.Method != "HEAD" {
		response.WriteHeader(405)
		return
	}
	path := request.URL.Path
	widget := strings.HasPrefix(path, "/widgets/")
	if widget {
		resource := strings.TrimPrefix(path, "/widgets/")
		shared := resource == "newsnext.js" || resource == "newsnext.css" || resource == "theme.js" || resource == "themes.css"
		var file string
		var err error
		if shared {
			file, err = safeFile(w.app.Config.WebDirectory, "widgets/"+resource)
		} else {
			id, name, ok := strings.Cut(resource, "/")
			if !ok || !identifier.MatchString(id) {
				http.NotFound(response, request)
				return
			}
			file, err = w.app.widgets.ViewFile(id, name)
		}
		if err != nil {
			http.NotFound(response, request)
			return
		}
		response.Header().Set("Access-Control-Allow-Origin", "*")
		response.Header().Set("Cache-Control", "no-store")
		if shared {
			response.Header().Set("Cache-Control", "public, no-cache")
		}
		resources := origin + "/widgets/"
		response.Header().Set("Content-Security-Policy", "sandbox allow-scripts; default-src 'self' "+resources+" data: blob:; script-src 'self' "+resources+" 'unsafe-inline'; style-src 'self' "+resources+" 'unsafe-inline'; connect-src 'none'")
		w.serveResource(response, request, file, shared, strings.HasSuffix(file, ".html"), 16<<20)
		return
	}
	route := path == "/" || path == "/index.html" || appBoardRoute.MatchString(path)
	w.mu.RLock()
	enabled := w.enabled
	w.mu.RUnlock()
	if !enabled && route {
		http.Error(response, "Web access is disabled. Enable it in the NewsNext desktop app.", 403)
		return
	}
	if w.app.Config.FrontendOrigin != "" {
		if !route {
			http.NotFound(response, request)
			return
		}
		target, _ := url.Parse(w.app.Config.FrontendOrigin)
		if localRequest("127.0.0.1", target.Host) && !localRequest("127.0.0.1", request.Host) {
			host, _, _ := strings.Cut(request.Host, ":")
			target.Host = netHostPort(host, target.Port())
		}
		target.Path = path
		target.RawQuery = request.URL.RawQuery
		response.Header().Set("Cache-Control", "no-store")
		http.Redirect(response, request, target.String(), 307)
		return
	}
	name := strings.TrimPrefix(path, "/")
	if route {
		name = "index.html"
	}
	file, err := safeFile(w.app.Config.WebDirectory, name)
	if err != nil {
		http.NotFound(response, request)
		return
	}
	response.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'")
	cache := "public, max-age=3600"
	if filepath.Ext(file) == ".html" {
		cache = "no-store"
	} else if strings.HasPrefix(path, "/assets/") && hashedAsset.MatchString(path) {
		cache = "public, max-age=31536000, immutable"
	}
	response.Header().Set("Cache-Control", cache)
	w.serveResource(response, request, file, true, false, 128<<20)
}
func netHostPort(host, port string) string {
	if strings.Contains(host, ":") {
		host = "[" + strings.Trim(host, "[]") + "]"
	}
	if port != "" {
		return host + ":" + port
	}
	return host
}
func (w *webServer) serveResource(response http.ResponseWriter, request *http.Request, path string, compressed, rewrite bool, limit int64) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(response, request)
		return
	}
	if info.Size() > limit {
		http.Error(response, "Resource exceeds size limit", 413)
		return
	}
	response.Header().Set("Content-Type", resourceType(path))
	if compressed {
		response.Header().Add("Vary", "Accept-Encoding")
	}
	selected, encoding := "", ""
	for _, choice := range acceptedEncodings(request.Header.Get("Accept-Encoding")) {
		if choice == "identity" {
			selected, encoding = path, choice
			break
		}
		if !compressed || rewrite || request.Header.Get("Range") != "" {
			continue
		}
		suffix := ".br"
		if choice == "gzip" {
			suffix = ".gz"
		}
		if variant, err := os.Stat(path + suffix); err == nil && variant.Mode().IsRegular() && variant.Size() < info.Size() {
			selected, encoding = path+suffix, choice
			break
		}
	}
	if selected == "" {
		response.WriteHeader(406)
		return
	}
	if encoding != "identity" {
		response.Header().Set("Content-Encoding", encoding)
	}
	if rewrite {
		body, err := readBounded(path, limit)
		if err != nil {
			http.Error(response, "Could not load Widget resource", 500)
			return
		}
		body, err = w.documents.rewrite(body)
		if err != nil {
			http.Error(response, "Could not load Widget document", 500)
			return
		}
		response.Header().Set("Content-Length", strconv.Itoa(len(body)))
		if request.Method != "HEAD" {
			response.Write(body)
		}
		return
	}
	file, err := os.Open(selected)
	if err != nil {
		http.NotFound(response, request)
		return
	}
	defer file.Close()
	if selectedInfo, err := file.Stat(); err == nil {
		response.Header().Set("Content-Length", strconv.FormatInt(selectedInfo.Size(), 10))
	}
	if !strings.Contains(response.Header().Get("Cache-Control"), "no-store") {
		response.Header().Set("ETag", fmt.Sprintf(`W/"%d-%d-%s"`, info.Size(), info.ModTime().UnixNano(), encoding))
	}
	http.ServeContent(response, request, filepath.Base(path), info.ModTime(), file)
}
