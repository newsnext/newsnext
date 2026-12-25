package app

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

// MyGo has finished publishing this development bundle before launching it.
// Refresh only existing registrations, using the same CLI registration owner as
// manual setup. No browser or desktop process is started by this command.
func refreshDevelopmentBrowserHosts(ctx context.Context, resources string) error {
	if !mygo.IsDev() {
		return nil
	}
	return registerBrowserHost(ctx, resources, "--registered")
}

func registerBrowserHost(ctx context.Context, resources, browser string) error {
	if resources == "" || browser == "" || (strings.HasPrefix(browser, "-") && browser != "--registered") {
		return fmt.Errorf("invalid browser registration target")
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, bundledCLI(resources), "install-native-host", browser)
	configureCommandProcess(command)
	if output, err := command.CombinedOutput(); err != nil {
		return fmt.Errorf("register browser host: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return nil
}
