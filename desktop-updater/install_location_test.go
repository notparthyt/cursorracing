package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMoveInstallation(t *testing.T) {
	tmp := t.TempDir()
	old := filepath.Join(tmp, "old")
	dest := filepath.Join(tmp, "new", "versions")
	config := filepath.Join(tmp, "settings", "install.json")
	if err := os.MkdirAll(old, 0700); err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(old, "122.exe")
	if err := os.WriteFile(src, []byte("game"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := migrate(config, old, dest, true); err != nil {
		t.Fatal(err)
	}
	root, err := readRoot(config)
	if err != nil || root != dest {
		t.Fatal(root, err)
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatal("old copy remains", err)
	}
	b, err := os.ReadFile(filepath.Join(dest, "122.exe"))
	if err != nil || string(b) != "game" {
		t.Fatal("bad copy", err)
	}
}

func TestMoveConflictPreservesOld(t *testing.T) {
	tmp := t.TempDir()
	old, dest := filepath.Join(tmp, "old"), filepath.Join(tmp, "new")
	for _, dir := range []string{old, dest} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(old, "122.exe"), []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dest, "122.exe"), []byte("other"), 0600); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(tmp, "install.json")
	if err := migrate(config, old, dest, true); err == nil {
		t.Fatal("expected conflict")
	}
	if _, err := os.Stat(filepath.Join(old, "122.exe")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(config); !os.IsNotExist(err) {
		t.Fatal("unexpected settings", err)
	}
}
