module newsnext/desktop

go 1.27.3

require (
	github.com/Microsoft/go-winio v0.6.4
	github.com/ebitengine/purego v0.11.1
	github.com/egoist/mygo v0.7.5-0.20261104112557-7d8b4144ac85
	github.com/gofrs/flock v0.13.1
	newsnext/server v0.0.0
)

require (
	github.com/go-text/typesetting v0.3.5 // indirect
	golang.org/x/image v0.46.0 // indirect
	golang.org/x/net v0.59.0 // indirect
	golang.org/x/sys v0.49.0 // indirect
	golang.org/x/text v0.43.0 // indirect
)

replace newsnext/server => ../daemon
