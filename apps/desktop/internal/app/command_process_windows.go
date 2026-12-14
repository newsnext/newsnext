package app

import (
	"os/exec"
	"syscall"
)

func configureCommandProcess(command *exec.Cmd) {
	// Run browser registration without allocating a console.
	const createNoWindow = 0x08000000
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
