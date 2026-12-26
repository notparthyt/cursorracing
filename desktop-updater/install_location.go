package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type settings struct {
	Root string `json:"root"`
}

func readRoot(config string) (string, error) {
	b, e := os.ReadFile(config)
	if e != nil {
		return "", e
	}
	var s settings
	if e = json.Unmarshal(b, &s); e != nil {
		return "", e
	}
	if !filepath.IsAbs(s.Root) {
		return "", errors.New("invalid installation folder")
	}
	return s.Root, nil
}
func saveRoot(config, root string) error {
	if !filepath.IsAbs(root) {
		return errors.New("choose an absolute installation folder")
	}
	if e := os.MkdirAll(filepath.Dir(config), 0700); e != nil {
		return e
	}
	b, e := json.Marshal(settings{root})
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(config), "settings-*.tmp")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if _, e = f.Write(b); e != nil {
		f.Close()
		return e
	}
	if e = f.Sync(); e != nil {
		f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	return os.Rename(f.Name(), config)
}
func fileHash(path string) ([]byte, error) {
	f, e := os.Open(path)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	h := sha256.New()
	if _, e = io.Copy(h, f); e != nil {
		return nil, e
	}
	return h.Sum(nil), nil
}
func samePath(a, b string) bool {
	x, e := os.Stat(a)
	if e != nil {
		return false
	}
	y, e := os.Stat(b)
	return e == nil && os.SameFile(x, y)
}
func copyVerified(src, dest string) error {
	if samePath(src, dest) {
		return nil
	}
	source, e := fileHash(src)
	if e != nil {
		return e
	}
	if existing, e := fileHash(dest); e == nil {
		if string(existing) == string(source) {
			return nil
		}
		return errors.New("a different game version already exists in the destination")
	}
	in, e := os.Open(src)
	if e != nil {
		return e
	}
	defer in.Close()
	out, e := os.CreateTemp(filepath.Dir(dest), "migrate-*.partial")
	if e != nil {
		return e
	}
	defer os.Remove(out.Name())
	if _, e = io.Copy(out, in); e != nil {
		out.Close()
		return e
	}
	if e = out.Sync(); e != nil {
		out.Close()
		return e
	}
	if e = out.Close(); e != nil {
		return e
	}
	result, e := fileHash(out.Name())
	if e != nil {
		return e
	}
	if string(result) != string(source) {
		return errors.New("copied game failed verification")
	}
	return os.Rename(out.Name(), dest)
}

// Only numeric game executables are migrated. Other user files are untouched.
func migrate(config, oldRoot, newRoot string, remove bool) error {
	if !filepath.IsAbs(newRoot) {
		return errors.New("choose an absolute installation folder")
	}
	if e := os.MkdirAll(newRoot, 0700); e != nil {
		return e
	}
	var copied []string
	entries, e := os.ReadDir(oldRoot)
	if e != nil && !os.IsNotExist(e) {
		return e
	}
	if !samePath(oldRoot, newRoot) {
		for _, entry := range entries {
			name := entry.Name()
			if !entry.Type().IsRegular() || !strings.HasSuffix(name, ".exe") {
				continue
			}
			n, e := strconv.ParseUint(strings.TrimSuffix(name, ".exe"), 10, 64)
			if e != nil || n == 0 {
				continue
			}
			src, dest := filepath.Join(oldRoot, name), filepath.Join(newRoot, name)
			if e = copyVerified(src, dest); e != nil {
				return fmt.Errorf("copy %s: %w", name, e)
			}
			copied = append(copied, src)
		}
	}
	if e = saveRoot(config, newRoot); e != nil {
		return e
	}
	if remove {
		for _, src := range copied {
			dest := filepath.Join(newRoot, filepath.Base(src))
			if samePath(src, dest) {
				continue
			}
			a, e := fileHash(src)
			if e != nil {
				continue
			}
			b, e := fileHash(dest)
			if e == nil && string(a) == string(b) {
				if e = os.Remove(src); e != nil {
					return fmt.Errorf("new folder saved, but could not remove %s: %w", src, e)
				}
			}
		}
	}
	return nil
}
