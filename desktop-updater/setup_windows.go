//go:build windows

package main

import (
	"fmt"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"
)

var user = syscall.NewLazyDLL("user32.dll")
var kernel = syscall.NewLazyDLL("kernel32.dll")
var shell = syscall.NewLazyDLL("shell32.dll")
var ole = syscall.NewLazyDLL("ole32.dll")

func wide(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }
func messageBox(hwnd uintptr, text string, flags uintptr) {
	user.NewProc("MessageBoxW").Call(hwnd, uintptr(unsafe.Pointer(wide(text))), uintptr(unsafe.Pointer(wide("CursorRacing"))), flags)
}
func showError(s string) { messageBox(0, s, 0x10) }

type browseInfo struct {
	Owner, Root     uintptr
	Display, Title  *uint16
	Flags           uint32
	Callback, Param uintptr
	Image           int32
}

func browse(hwnd uintptr) string {
	var display [260]uint16
	bi := browseInfo{Owner: hwnd, Display: &display[0], Title: wide("Choose the CursorRacing installation folder"), Flags: 0x1 | 0x40 | 0x10}
	pidl, _, _ := shell.NewProc("SHBrowseForFolderW").Call(uintptr(unsafe.Pointer(&bi)))
	if pidl == 0 {
		return ""
	}
	defer ole.NewProc("CoTaskMemFree").Call(pidl)
	var path [32768]uint16
	ok, _, _ := shell.NewProc("SHGetPathFromIDListEx").Call(pidl, uintptr(unsafe.Pointer(&path[0])), uintptr(len(path)), 0)
	if ok == 0 {
		return ""
	}
	return syscall.UTF16ToString(path[:])
}

type wndClass struct {
	Style                              uint32
	Proc                               uintptr
	ClassExtra, WindowExtra            int32
	Instance, Icon, Cursor, Background uintptr
	Menu, Name                         *uint16
}
type point struct{ X, Y int32 }
type msg struct {
	Hwnd           uintptr
	Message        uint32
	Wparam, Lparam uintptr
	Time           uint32
	Pt             point
	Private        uint32
}

var ui struct {
	hwnd, edit, check, status, install, browse uintptr
	old, config, seed                          string
	offline, busy                              bool
	game                                       string
	result                                     chan error
}

func control(class, title string, style uintptr, x, y, w, h int, id uintptr) uintptr {
	instance, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	handle, _, _ := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(wide(class))), uintptr(unsafe.Pointer(wide(title))), style|0x40000000|0x10000000, uintptr(x), uintptr(y), uintptr(w), uintptr(h), ui.hwnd, id, instance, 0)
	font, _, _ := syscall.NewLazyDLL("gdi32.dll").NewProc("GetStockObject").Call(17)
	user.NewProc("SendMessageW").Call(handle, 0x30, font, 1)
	return handle
}
func setText(hwnd uintptr, s string) {
	user.NewProc("SetWindowTextW").Call(hwnd, uintptr(unsafe.Pointer(wide(s))))
}
func getText(hwnd uintptr) string {
	n, _, _ := user.NewProc("GetWindowTextLengthW").Call(hwnd)
	b := make([]uint16, n+1)
	user.NewProc("GetWindowTextW").Call(hwnd, uintptr(unsafe.Pointer(&b[0])), n+1)
	return syscall.UTF16ToString(b)
}
func enable(hwnd uintptr, yes bool) {
	var v uintptr
	if yes {
		v = 1
	}
	user.NewProc("EnableWindow").Call(hwnd, v)
}
func post(id, w uintptr) { user.NewProc("PostMessageW").Call(ui.hwnd, id, w, 0) }
func wndProc(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr {
	switch message {
	case 0x111:
		if ui.busy {
			return 0
		}
		switch wparam & 0xffff {
		case 101:
			if p := browse(hwnd); p != "" {
				setText(ui.edit, p)
			}
		case 102:
			base := getText(ui.edit)
			if !filepath.IsAbs(base) {
				messageBox(hwnd, "Choose an absolute folder path.", 0x10)
				return 0
			}
			root := filepath.Join(base, "versions")
			checked, _, _ := user.NewProc("SendMessageW").Call(ui.check, 0xf0, 0, 0)
			ui.busy = true
			for _, h := range []uintptr{ui.edit, ui.check, ui.install, ui.browse} {
				enable(h, false)
			}
			setText(ui.status, "Preparing game files. This may take several minutes.")
			go func() {
				err := migrate(ui.config, ui.old, root, checked == 1)
				if err == nil {
					reportProgress = func(n, total int) {
						if total > 0 && (n == total || n*100/total != (n-1)*100/total) {
							post(0x8001, uintptr(n*100/total))
						}
					}
					ui.game, err = prepare(root, ui.seed, ui.offline)
					reportProgress = nil
				}
				ui.result <- err
				post(0x8002, 0)
			}()
		case 103:
			user.NewProc("DestroyWindow").Call(hwnd)
		}
		return 0
	case 0x8001:
		setText(ui.status, fmt.Sprintf("Preparing game files — %d%%", wparam))
		return 0
	case 0x8002:
		err := <-ui.result
		ui.busy = false
		if err == nil {
			user.NewProc("DestroyWindow").Call(hwnd)
			return 0
		}
		messageBox(hwnd, err.Error(), 0x10)
		setText(ui.status, "Installation could not finish. Check the folder and connection.")
		for _, h := range []uintptr{ui.edit, ui.check, ui.install, ui.browse} {
			enable(h, true)
		}
		return 0
	case 0x10:
		if !ui.busy {
			user.NewProc("DestroyWindow").Call(hwnd)
		}
		return 0
	case 0x2:
		user.NewProc("PostQuitMessage").Call(0)
		return 0
	}
	r, _, _ := user.NewProc("DefWindowProcW").Call(hwnd, uintptr(message), wparam, lparam)
	return r
}
func setup(config, initial, legacy, seed string, offline bool) (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole.NewProc("CoInitializeEx").Call(0, 2)
	defer ole.NewProc("CoUninitialize").Call()
	ui.hwnd = 0
	ui.game = ""
	ui.busy = false
	ui.config = config
	ui.old = initial
	ui.seed = seed
	ui.offline = offline
	ui.result = make(chan error, 1)
	instance, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	cursor, _, _ := user.NewProc("LoadCursorW").Call(0, 32512)
	class := wndClass{Proc: syscall.NewCallback(wndProc), Instance: instance, Cursor: cursor, Background: 16, Name: wide("CursorRacingSetup")}
	user.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class)))
	hwnd, _, err := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class.Name)), uintptr(unsafe.Pointer(wide("CursorRacing Setup"))), 0x00ca0000, 0x80000000, 0x80000000, 650, 350, 0, 0, instance, 0)
	if hwnd == 0 {
		return "", fmt.Errorf("cannot open setup window: %v", err)
	}
	ui.hwnd = hwnd
	control("STATIC", "CursorRacing", 0, 24, 20, 560, 26, 0)
	control("STATIC", "Choose where to keep the offline game and future updates.", 0, 24, 55, 575, 24, 0)
	control("STATIC", "Installation folder", 0, 24, 91, 550, 22, 0)
	ui.edit = control("EDIT", filepath.Dir(initial), 0x00800080|0x00010000, 24, 116, 470, 28, 100)
	ui.browse = control("BUTTON", "Browse…", 0x00010000, 505, 116, 108, 28, 101)
	ui.check = control("BUTTON", "Remove old game files after verified copy", 0x00010003, 24, 157, 570, 26, 104)
	ui.status = control("STATIC", "The first download needs about 2.2 GB of free space.", 0, 24, 198, 580, 34, 0)
	ui.install = control("BUTTON", "Install / Move", 0x00010001, 393, 252, 130, 32, 102)
	control("BUTTON", "Cancel", 0x00010000, 530, 252, 83, 32, 103)
	user.NewProc("ShowWindow").Call(hwnd, 5)
	user.NewProc("UpdateWindow").Call(hwnd)
	var m msg
	for {
		n, _, _ := user.NewProc("GetMessageW").Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(n) <= 0 {
			break
		}
		handled, _, _ := user.NewProc("IsDialogMessageW").Call(hwnd, uintptr(unsafe.Pointer(&m)))
		if handled == 0 {
			user.NewProc("TranslateMessage").Call(uintptr(unsafe.Pointer(&m)))
			user.NewProc("DispatchMessageW").Call(uintptr(unsafe.Pointer(&m)))
		}
	}
	return ui.game, nil
}
