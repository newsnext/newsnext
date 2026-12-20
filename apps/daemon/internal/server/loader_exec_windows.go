package server

import (
	"context"
	"os"
	"slices"
	"strings"
	"sync"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

// WinBase.h: ProcThreadAttributeValue(ProcThreadAttributeJobList, FALSE, TRUE, FALSE).
const procThreadAttributeJobList = 0x0002000d

func (c loaderCommand) run(ctx context.Context, stdout, stderr *os.File) (int, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	closeJob := sync.OnceFunc(func() { windows.CloseHandle(job) })
	defer closeJob()
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return 0, err
	}
	process, err := c.startInJob(ctx, job, stdout, stderr)
	if err != nil {
		return 0, err
	}
	defer windows.CloseHandle(process)
	stop := context.AfterFunc(ctx, closeJob)
	defer stop()
	if _, err := windows.WaitForSingleObject(process, windows.INFINITE); err != nil {
		return 0, err
	}
	var code uint32
	err = windows.GetExitCodeProcess(process, &code)
	return int(code), err
}

// os/exec cannot specify a job list. Assign the job at creation so even an
// immediately spawned child is covered. Fail closed if assignment fails.
func (c loaderCommand) startInJob(ctx context.Context, job windows.Handle, stdout, stderr *os.File) (windows.Handle, error) {
	attrs, err := windows.NewProcThreadAttributeList(2)
	if err != nil {
		return 0, err
	}
	defer attrs.Delete()
	if err := attrs.Update(procThreadAttributeJobList, unsafe.Pointer(&job), unsafe.Sizeof(job)); err != nil {
		return 0, err
	}
	stdin, err := os.Open(os.DevNull)
	if err != nil {
		return 0, err
	}
	defer stdin.Close()
	var handles [3]windows.Handle
	self := windows.CurrentProcess()
	for i, file := range []*os.File{stdin, stdout, stderr} {
		if err := windows.DuplicateHandle(self, windows.Handle(file.Fd()), self, &handles[i], 0, true, windows.DUPLICATE_SAME_ACCESS); err != nil {
			return 0, err
		}
		defer windows.CloseHandle(handles[i])
	}
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&handles[0]), unsafe.Sizeof(handles)); err != nil {
		return 0, err
	}
	var startup windows.StartupInfoEx
	startup.Cb = uint32(unsafe.Sizeof(startup))
	startup.Flags = windows.STARTF_USESTDHANDLES | windows.STARTF_USESHOWWINDOW
	startup.ShowWindow = windows.SW_HIDE
	startup.StdInput, startup.StdOutput, startup.StdErr = handles[0], handles[1], handles[2]
	startup.ProcThreadAttributeList = attrs.List()

	exe, err := windows.UTF16PtrFromString(c.path)
	if err != nil {
		return 0, err
	}
	line, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(append([]string{c.path}, c.args...)))
	if err != nil {
		return 0, err
	}
	dir, err := windows.UTF16PtrFromString(c.dir)
	if err != nil {
		return 0, err
	}
	slices.SortFunc(c.env, func(a, b string) int { return strings.Compare(strings.ToUpper(a), strings.ToUpper(b)) })
	env := utf16.Encode([]rune(strings.Join(c.env, "\x00") + "\x00\x00"))
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.CREATE_NO_WINDOW | windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT)
	if err := windows.CreateProcess(exe, line, nil, nil, true, flags, &env[0], dir, &startup.StartupInfo, &pi); err != nil {
		return 0, err
	}
	windows.CloseHandle(pi.Thread)
	return pi.Process, nil
}
