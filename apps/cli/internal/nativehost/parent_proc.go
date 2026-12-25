//go:build !darwin && !windows

package nativehost

import (
	"os"
	"strconv"
	"strings"
)

func parentPath() string {
	if path, err := os.Readlink("/proc/" + strconv.Itoa(os.Getppid()) + "/exe"); err == nil {
		return path
	}
	name, _ := os.ReadFile("/proc/" + strconv.Itoa(os.Getppid()) + "/comm")
	return strings.TrimSpace(string(name))
}
