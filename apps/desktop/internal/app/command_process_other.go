//go:build !windows

package app

import "os/exec"

func configureCommandProcess(*exec.Cmd) {}
