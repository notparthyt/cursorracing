package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPayloadDiscovery(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "CursorRacing", "versions")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"124.exe", "other.exe"} {
		f, err := os.Create(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		err = f.Truncate(64 << 20)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
	}
	got := payloadCandidates([]string{root, root})
	if len(got) != 1 || filepath.Base(got[0]) != "124.exe" {
		t.Fatal(got)
	}
}
