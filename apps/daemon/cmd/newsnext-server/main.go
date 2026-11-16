package main

import (
 daemonruntime "newsnext/server/runtime"
	"context"
	"errors"
	"flag"
	"fmt"
	"newsnext/server/internal/server"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		var failure *server.Error
		if errors.As(err, &failure) && failure.Code == "ELOCKED" {
			os.Exit(75)
		}
		os.Exit(1)
	}
}
func run() error {
	var options server.Options
	flag.StringVar(&options.Root, "config-dir", "", "Configuration directory")
	flag.StringVar(&options.Database, "db", "", "History database")
	flag.StringVar(&options.Endpoint, "endpoint", "", "IPC endpoint")
	flag.StringVar(&options.Resources, "resources", "", "Runtime libraries")
	flag.StringVar(&options.WebDirectory, "web-directory", "", "Built Web directory")
	flag.StringVar(&options.RuntimeDirectory, "runtime-directory", "", "Complete runtime snapshot")
	flag.BoolVar(&options.Production, "production", false, "Production identity")
	flag.BoolVar(&options.Create, "create", false, "Initialize storage")
	flag.BoolVar(&options.Readonly, "readonly", false, "Read-only storage")
	flag.Parse()
	if flag.NArg() != 0 {
		return errors.New("unexpected arguments")
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	config, err := server.ResolveConfig(options)
	if err != nil {
		return err
	}
	options = config.Options
	options.OnStop = func(explicit bool) {
		if explicit {
			if err := daemonruntime.Pause(config.Root); err != nil {
				fmt.Fprintln(os.Stderr, err)
			}
		}
		cancel()
	}
	options.OnOpenRadar = func(connection server.RadarConnection) error {
		request, stop := context.WithTimeout(ctx, 15*time.Second)
		defer stop()
		_, err := server.Call(request, config.Endpoint+".desktop", "radar", map[string]any{"backend": connection.Backend, "token": connection.Token})
		return err
	}
	service, err := server.StartContext(ctx, options)
	if err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, "NewsNext Server ready:", service.URL())
	select {
	case <-ctx.Done():
	case <-service.Closed():
		return nil
	}
	closing, stop := context.WithTimeout(context.Background(), 15*time.Second)
	defer stop()
	return service.Close(closing)
}
