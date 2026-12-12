module newsnext/desktop

go 1.27.3

require (
	github.com/Microsoft/go-winio v0.6.4
	github.com/MoeForge/moego v0.1.0-alpha.5
	github.com/ebitengine/purego v0.11.3
	github.com/egoist/mygo v1.0.0-beta.10
	github.com/gofrs/flock v0.13.2
	github.com/skip2/go-qrcode v0.0.0-20200617195104-da1b6568686e
	newsnext/server v0.0.0
)

require (
	github.com/go-text/typesetting v0.3.5 // indirect
	golang.org/x/image v0.48.0 // indirect
	golang.org/x/net v0.63.0 // indirect
	golang.org/x/sys v0.50.0 // indirect
	golang.org/x/text v0.44.0 // indirect
)

replace newsnext/server => ../daemon
