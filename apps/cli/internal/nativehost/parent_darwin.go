package nativehost

import (
	"os"

	"golang.org/x/sys/unix"
)

func parentPath() string {
	// The executable path follows argc and ends at the first NUL.
	if data, err := unix.SysctlRaw("kern.procargs2", os.Getppid()); err == nil && len(data) > 4 {
		return unix.ByteSliceToString(data[4:])
	}
	info, err := unix.SysctlKinfoProc("kern.proc.pid", os.Getppid())
	if err != nil {
		return ""
	}
	return unix.ByteSliceToString(info.Proc.P_comm[:])
}
