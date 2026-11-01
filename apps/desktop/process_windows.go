package main

import (
	"os/exec"
	"syscall"
)

func configureBackendProcess(command *exec.Cmd) {
	// Keep the owned stdio pipes without allocating a Windows Terminal window.
	const createNoWindow = 0x08000000
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
