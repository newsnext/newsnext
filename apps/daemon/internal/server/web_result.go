package server

import (
	"compress/gzip"
	"io"
	"net/http"
	"slices"
	"sync"

	"github.com/MoeForge/moego/json"
)

var webCompressors = sync.Pool{New: func() any {
	writer, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return writer
}}

type webResultEncoding struct {
	gzip, identity bool
}

// Negotiate before dispatch so a rejected encoding cannot hide a committed write.
func negotiateWebResult(response http.ResponseWriter, request *http.Request) (webResultEncoding, bool) {
	response.Header().Add("Vary", "Accept-Encoding")
	choices := acceptedEncodings(request.Header.Get("Accept-Encoding"))
	identity, compressed := slices.Index(choices, "identity"), slices.Index(choices, "gzip")
	if identity < 0 && compressed < 0 {
		response.WriteHeader(http.StatusNotAcceptable)
		return webResultEncoding{}, false
	}
	return webResultEncoding{
		gzip:     compressed >= 0 && (identity < 0 || compressed < identity),
		identity: identity >= 0,
	}, true
}

// Compress large Web RPC and Widget results without buffering a second copy of
// the response. Leave event streams, images and native transports independent.
func (encoding webResultEncoding) write(response http.ResponseWriter, frame Object) error {
	data, err := json.Marshal(frame)
	if err != nil {
		return err
	}
	header := response.Header()
	header.Set("Content-Type", "application/json")
	header.Set("Cache-Control", "no-store")
	if !encoding.gzip || (encoding.identity && len(data) < webCompressionThreshold) {
		response.Write(data)
		return nil
	}
	header.Set("Content-Encoding", "gzip")
	writer := webCompressors.Get().(*gzip.Writer)
	writer.Reset(response)
	writer.Write(data)
	writer.Close()
	writer.Reset(io.Discard)
	webCompressors.Put(writer)
	return nil
}
