//go:build !windows

package main

import "os/exec"

func configureBackendProcess(*exec.Cmd) {}
