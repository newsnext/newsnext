package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"newsnext/server/internal/server"
)

func main() {
	var resources string
	flag.StringVar(&resources, "resources", "dist", "Script libraries")
	flag.Parse()
	if flag.NArg() != 1 {
		fmt.Fprintln(os.Stderr, "Expected a Source directory or manifest file")
		os.Exit(1)
	}
	root, err := filepath.Abs(flag.Arg(0))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	resources, err = filepath.Abs(resources)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	sources, feeds, err := server.ValidateSources(context.Background(), root, resources)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("Validated %d Sources and %d Feeds\n", sources, feeds)
}
