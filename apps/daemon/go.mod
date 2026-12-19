module newsnext/server

go 1.27.3

require (
	github.com/JohannesKaufmann/html-to-markdown/v2 v2.5.2
	github.com/Microsoft/go-winio v0.6.4
	github.com/MoeForge/moego v0.1.0-alpha.6
	github.com/MoeForge/moejs v0.1.1
	github.com/PuerkitoBio/goquery v1.14.0
	github.com/andybalholm/cascadia v1.3.5
	github.com/coder/websocket v1.8.16
	github.com/dlclark/regexp2/v2 v2.14.0
	github.com/evanw/esbuild v0.28.2
	github.com/fsnotify/fsnotify v1.10.1
	github.com/gofrs/flock v0.13.2
	github.com/itlightning/dateparse v0.2.1
	github.com/klauspost/compress v1.20.2
	github.com/liustack/sqlite v0.11.0
	github.com/nationallibraryofnorway/whatwg-url v0.9.1
	github.com/robfig/cron/v3 v3.0.1
	github.com/santhosh-tekuri/jsonschema/v6 v6.0.3
	github.com/sixafter/nanoid v1.68.0
	golang.org/x/net v0.65.0
	golang.org/x/text v0.45.0
)

require (
	github.com/JohannesKaufmann/dom v0.3.1 // indirect
	github.com/sixafter/aes-ctr-drbg v1.23.0 // indirect
	github.com/sixafter/prng-chacha v1.20.0 // indirect
	golang.org/x/crypto v0.61.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
)

replace github.com/MoeForge/moego => github.com/foursmith/moego v0.1.0-alpha.6.foursmith.1
