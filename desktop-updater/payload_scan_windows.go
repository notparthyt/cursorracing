//go:build windows

package main

import (
	"os"
	"syscall"
	"unsafe"
)

func payloadDrives() []string {
	k := syscall.NewLazyDLL("kernel32.dll")
	mask, _, _ := k.NewProc("GetLogicalDrives").Call()
	getType := k.NewProc("GetDriveTypeW")
	var roots []string
	for i := 0; i < 26; i++ {
		if mask&(1<<i) == 0 {
			continue
		}
		root := string(rune('A'+i)) + ":\\"
		p, err := syscall.UTF16PtrFromString(root)
		if err != nil {
			continue
		}
		kind, _, _ := getType.Call(uintptr(unsafe.Pointer(p)))
		// Include mounted network drives as well as fixed and removable storage.
		// Optical drives are excluded because they cannot hold an installation.
		if kind == 3 || kind == 2 || kind == 4 {
			roots = append(roots, root)
		}
	}
	return roots
}

func isReparsePoint(_ string, entry os.DirEntry) bool {
	info, err := entry.Info()
	if err != nil {
		return true
	}
	data, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return ok && data.FileAttributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0
}
