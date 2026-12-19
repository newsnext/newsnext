module newsnext/desktop

go 1.27.3

require (
	github.com/Microsoft/go-winio v0.6.4
	github.com/MoeForge/moego v0.1.0-alpha.6
	github.com/egoist/mygo v1.0.0-beta.14
	github.com/gofrs/flock v0.13.2
	github.com/skip2/go-qrcode v0.0.0-20200617195104-da1b6568686e
	newsnext/server v0.0.0
)

require (
	github.com/cloudflare/circl v1.6.2 // indirect
	github.com/ebitengine/purego v0.11.3 // indirect
	github.com/go-text/typesetting v0.3.5 // indirect
	golang.org/x/crypto v0.61.0 // indirect
	golang.org/x/image v0.48.0 // indirect
	golang.org/x/net v0.65.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
	golang.org/x/text v0.45.0 // indirect
)

replace newsnext/server => ../daemon

replace github.com/MoeForge/moego => github.com/foursmith/moego v0.1.0-alpha.6.foursmith.1
