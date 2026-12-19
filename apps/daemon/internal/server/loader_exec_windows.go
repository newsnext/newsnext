package server

import (
	"os/exec"
	"syscall"
)

func configureLoaderCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
