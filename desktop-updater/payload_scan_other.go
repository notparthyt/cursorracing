//go:build !windows

package main

import "os"

func payloadDrives() []string                     { return nil }
func isReparsePoint(_ string, _ os.DirEntry) bool { return false }
