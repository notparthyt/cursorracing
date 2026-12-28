package main

import (
	"os"
	"path/filepath"
	"strings"
)

// Discover payloads by name and location only. File contents are never trusted
// until their chunks match the signed manifest during installation.
func payloadCandidates(roots []string) []string {
	var found []string
	visitPayloads(roots, func(path string) bool { found = append(found, path); return false })
	return found
}

// Visit candidates as they are discovered so a matching payload stops the scan early.
func visitPayloads(roots []string, visit func(string) bool) {
	stopped := false
	seen := make(map[string]bool)
	var walk func(string)
	walk = func(dir string) {
		entries, err := os.ReadDir(dir)
		if err != nil || stopped {
			return
		}
		for _, entry := range entries {
			if stopped {
				return
			}
			name := strings.ToLower(entry.Name())
			path := filepath.Join(dir, entry.Name())
			if !entry.IsDir() && !strings.HasSuffix(name, ".exe") {
				continue
			}
			if entry.Type()&os.ModeSymlink != 0 || isReparsePoint(path, entry) {
				continue
			}
			if entry.IsDir() {
				switch name {
				case "windows", "$recycle.bin", "system volume information", "node_modules", ".git", "winsxs":
					continue
				}
				walk(path)
				continue
			}
			if !entry.Type().IsRegular() || !strings.HasSuffix(name, ".exe") {
				continue
			}
			gameName := name == "cursorracing-game.exe" || name == "cursorracing.exe" ||
				(strings.HasPrefix(name, "cursorracing-rust") && strings.HasSuffix(name, ".exe"))
			versionName := false
			if strings.EqualFold(filepath.Base(dir), "versions") &&
				strings.Contains(strings.ToLower(dir), "cursorracing") {
				stem := strings.TrimSuffix(name, ".exe")
				versionName = stem != "" && strings.Trim(stem, "0123456789") == ""
			}
			if !gameName && !versionName {
				continue
			}
			info, err := entry.Info()
			if err == nil && info.Size() >= 64<<20 {
				key := strings.ToLower(filepath.Clean(path))
				if !seen[key] {
					seen[key] = true
					stopped = visit(path)
				}
			}
		}
	}
	for _, root := range roots {
		walk(root)
	}
}
