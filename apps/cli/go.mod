module newsnext/cli

go 1.27.3

require (
	github.com/Microsoft/go-winio v0.6.4
	github.com/MoeForge/moego v0.1.0-alpha.5
	github.com/gofrs/flock v0.13.2
	github.com/spf13/cobra v1.10.2
	github.com/spf13/pflag v1.0.9
	newsnext/server v0.0.0
)

require (
	github.com/inconshreveable/mousetrap v1.1.0 // indirect
	golang.org/x/sys v0.50.0 // indirect
)

replace newsnext/server => ../daemon
