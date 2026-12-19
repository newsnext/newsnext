package script

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

func TestConsoleHostAccumulatesBoundedOutput(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	code := `for(let index=0;index<10000;index++)console.log('line',index);console.info('info');console.debug('debug');console.warn('warn');console.error('error');return 42`
	output, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(output.Stdout, "\n") != 10002 || !strings.HasPrefix(output.Stdout, "line 0\nline 1\n") || !strings.HasSuffix(output.Stdout, "line 9999\ninfo\ndebug\n") || output.Stderr != "warn\nerror\n" {
		t.Fatal("Console output ordering or destination changed")
	}
	_, err = engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": `console.log('x'.repeat(16*1024*1024))`}, t.TempDir(), Host{}, nil)
	if err == nil || !strings.Contains(err.Error(), "output exceeds 16 MiB") {
		t.Fatalf("Console output limit lost: %v", err)
	}
}

func TestHashHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := hashText(ctx, "data", "SHA-256"); !errors.Is(err, context.Canceled) {
		t.Fatalf("Canceled hash continued: %v", err)
	}
}
