//go:build windows

package main

import (
	"fmt"
	"os"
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

// OPENFILENAMEW lets users select a payload even if it is outside a scanned folder.
type openFileName struct {
	Size                         uint32
	Owner, Instance              uintptr
	Filter, CustomFilter         *uint16
	MaxCustomFilter, FilterIndex uint32
	File                         *uint16
	MaxFile                      uint32
	FileTitle                    *uint16
	MaxFileTitle                 uint32
	InitialDir, Title            *uint16
	Flags                        uint32
	FileOffset, FileExtension    uint16
	DefaultExtension             *uint16
	CustomData, Hook             uintptr
	TemplateName                 *uint16
	Reserved                     uintptr
	Reserved2, FlagsEx           uint32
}

func browsePayload(hwnd uintptr) string {
	var path [32768]uint16
	filter := []uint16{'G', 'a', 'm', 'e', ' ', 'e', 'x', 'e', 0, '*', '.', 'e', 'x', 'e', 0, 0}
	of := openFileName{Owner: hwnd, Filter: &filter[0], File: &path[0], MaxFile: uint32(len(path)), Title: wide("Select an existing CursorRacing game executable"), Flags: 0x80000 | 0x1000 | 0x800 | 0x8}
	of.Size = uint32(unsafe.Sizeof(of))
	ok, _, _ := syscall.NewLazyDLL("comdlg32.dll").NewProc("GetOpenFileNameW").Call(uintptr(unsafe.Pointer(&of)))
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
	automatic                                  bool
	bar                                        uintptr
	failure                                    error
	hwnd, edit, check, status, install, browse uintptr
	old, config, seed                          string
	payloadEdit, payloadBrowse                 uintptr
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
		case 105:
			if p := browsePayload(hwnd); p != "" {
				setText(ui.payloadEdit, p)
			}
		case 102:
			ui.seed = getText(ui.payloadEdit)
			if ui.seed != "" {
				if info, err := os.Stat(ui.seed); err != nil || !info.Mode().IsRegular() {
					messageBox(hwnd, "Select an existing game executable.", 0x10)
					return 0
				}
			}
			base := getText(ui.edit)
			if !filepath.IsAbs(base) {
				messageBox(hwnd, "Choose an absolute folder path.", 0x10)
				return 0
			}
			root := filepath.Join(base, "versions")
			checked, _, _ := user.NewProc("SendMessageW").Call(ui.check, 0xf0, 0, 0)
			ui.busy = true
			for _, h := range []uintptr{ui.edit, ui.check, ui.install, ui.browse, ui.payloadEdit, ui.payloadBrowse} {
				enable(h, false)
			}
			setText(ui.status, "Preparing game files. This may take several minutes.")
			go func() {
				err := migrate(ui.config, ui.old, root, checked == 1)
				if err == nil {
					reportProgress = showProgress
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
	case 0x8003:
		labels := []string{"Checking for updates…", "Checking existing files for reusable data…", "Verifying the completed download…", "Update unavailable. Starting the installed game."}
		setText(ui.status, labels[wparam])
		if wparam == unavailable {
			messageBox(hwnd, labels[wparam], 0x40)
		}
		return 0
	case 0x8001:
		user.NewProc("SendMessageW").Call(ui.bar, 0x402, wparam, 0)
		setText(ui.status, fmt.Sprintf("Installing game files — %d%%", wparam))
		return 0
	case 0x8002:
		err := <-ui.result
		ui.busy = false
		if ui.automatic {
			ui.failure = err
		}
		if err == nil || ui.automatic {
			user.NewProc("DestroyWindow").Call(hwnd)
			return 0
		}
		messageBox(hwnd, err.Error(), 0x10)
		setText(ui.status, "Installation could not finish. Check the folder and connection.")
		for _, h := range []uintptr{ui.edit, ui.check, ui.install, ui.browse, ui.payloadEdit, ui.payloadBrowse} {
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
func launchWithProgress(config, root, seed string, offline bool) (string, error) {
	if offline {
		return prepare(root, seed, true)
	}
	return updaterWindow(config, root, seed, offline, true)
}
func setup(config, initial, legacy, seed string, offline bool) (string, error) {
	return updaterWindow(config, initial, seed, offline, false)
}
func updaterWindow(config, initial, seed string, offline, automatic bool) (string, error) {
	ui.automatic = automatic
	ui.failure = nil
	syscall.NewLazyDLL("comctl32.dll").NewProc("InitCommonControls").Call()
	reportStatus = func(stage int) { post(0x8003, uintptr(stage)) }
	defer func() { reportStatus = nil; reportProgress = nil }()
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
	title, height := "CursorRacing Setup", uintptr(430)
	if automatic {
		title, height = "CursorRacing Updater", 165
	}
	hwnd, _, err := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class.Name)), uintptr(unsafe.Pointer(wide(title))), 0x00ca0000, 0x80000000, 0x80000000, 650, height, 0, 0, instance, 0)
	if hwnd == 0 {
		return "", fmt.Errorf("cannot open setup window: %v", err)
	}
	ui.hwnd = hwnd
	if automatic {
		ui.busy = true
		ui.status = control("STATIC", "Checking for updates…", 0, 24, 22, 580, 34, 0)
		ui.bar = control("msctls_progress32", "", 0, 24, 67, 580, 20, 0)
		go func() {
			reportProgress = showProgress
			var err error
			ui.game, err = prepare(initial, seed, offline)
			ui.result <- err
			post(0x8002, 0)
		}()
	} else {
		control("STATIC", "CursorRacing", 0, 24, 20, 560, 26, 0)
		control("STATIC", "Choose where to keep the offline game and future updates.", 0, 24, 55, 575, 24, 0)
		control("STATIC", "Installation folder", 0, 24, 91, 550, 22, 0)
		ui.edit = control("EDIT", filepath.Dir(initial), 0x00800080|0x00010000, 24, 116, 470, 28, 100)
		ui.browse = control("BUTTON", "Browse…", 0x00010000, 505, 116, 108, 28, 101)
		ui.check = control("BUTTON", "Remove old game files after verified copy", 0x00010003, 24, 157, 570, 26, 104)
		control("STATIC", "Existing game executable (optional)", 0, 24, 190, 550, 22, 0)
		ui.payloadEdit = control("EDIT", seed, 0x00800080|0x00010000, 24, 215, 470, 28, 106)
		ui.payloadBrowse = control("BUTTON", "Find file...", 0x00010000, 505, 215, 108, 28, 105)
		ui.status = control("STATIC", "Mounted drives are searched for reusable game files.", 0, 24, 253, 580, 30, 0)
		ui.install = control("BUTTON", "Install / Move", 0x00010001, 393, 322, 130, 32, 102)
		control("BUTTON", "Cancel", 0x00010000, 530, 322, 83, 32, 103)
		ui.bar = control("msctls_progress32", "", 0, 24, 292, 580, 12, 0)
	}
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
	return ui.game, ui.failure
}

func showProgress(done, total int) {
	if total > 0 {
		post(0x8001, uintptr(int64(done)*100/int64(total)))
	}
}
