package script

import (
	"context"
	"errors"
	"net/http"
	"strings"
	_ "time/tzdata"

	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/eventloop"
	"github.com/MoeForge/moejs/node"
	"github.com/MoeForge/moejs/webapi"
)

type runtimeEnvironment struct {
	stdout, stderr strings.Builder
	close          func()
}

func (environment *runtimeEnvironment) Close() { environment.close() }

// Own the lifetime of standard Web/Node APIs and their execution-local output.
func installStandardRuntime(ctx context.Context, loop *eventloop.Loop, client *http.Client) (*runtimeEnvironment, error) {
	rt := loop.Runtime()
	// Each VM runs once. Inherit the execution deadline and values as well as cancellation.
	web, err := webapi.Install(loop, webapi.Options{Client: client, Context: ctx})
	if err != nil {
		return nil, err
	}
	stop := context.AfterFunc(ctx, func() { web.Close(); loop.Interrupt(context.Cause(ctx)) })
	files, err := node.InstallLoop(loop, node.Options{Buffer: true})
	if err != nil {
		stop()
		web.Close()
		return nil, err
	}

	environment := &runtimeEnvironment{close: func() { files.Close(); stop(); web.Close() }}
	var outputSize int
	console := Object{}
	for _, level := range []string{"log", "info", "debug", "warn", "error"} {
		console[level] = moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			parts := []string{}
			for _, arg := range args {
				if arg.IsString() {
					parts = append(parts, arg.String())
				} else {
					b, err := rt.AppendJSON(nil, arg)
					if err == nil {
						parts = append(parts, string(b))
					}
				}
			}
			line := strings.Join(parts, " ") + "\n"
			outputSize += len(line)
			if outputSize > 16*1024*1024 {
				return moejs.Undefined(), errors.New("JavaScript output exceeds 16 MiB")
			}
			if level == "warn" || level == "error" {
				environment.stderr.WriteString(line)
			} else {
				environment.stdout.WriteString(line)
			}
			return moejs.Undefined(), nil
		})
	}
	if err := rt.SetGlobal("console", console); err != nil {
		environment.Close()
		return nil, err
	}

	return environment, nil
}
