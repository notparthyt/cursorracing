package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestSignedManifest(t *testing.T) {
	pub, priv, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	m := Manifest{Version: 1, Size: 1, Hash: digest([]byte{1}), Base: "https://example.org/chunks", Chunks: []Chunk{{Hash: digest([]byte{1}), Size: 1}}}
	payload, _ := json.Marshal(m)
	env := Envelope{base64.StdEncoding.EncodeToString(payload), base64.StdEncoding.EncodeToString(ed25519.Sign(priv, payload))}
	raw, _ := json.Marshal(env)
	key := base64.StdEncoding.EncodeToString(pub)
	if _, e = verifyEnvelope(raw, key); e != nil {
		t.Fatal(e)
	}
	env.Payload = base64.StdEncoding.EncodeToString([]byte("{}"))
	raw, _ = json.Marshal(env)
	if _, e = verifyEnvelope(raw, key); e == nil {
		t.Fatal("accepted tampered manifest")
	}
}
func TestLocalReuse(t *testing.T) {
	dir := t.TempDir()
	data := bytes.Repeat([]byte("CursorRacing"), 200000)
	src := filepath.Join(dir, "seed.exe")
	if e := os.WriteFile(src, data, 0600); e != nil {
		t.Fatal(e)
	}
	m := Manifest{Version: 2, Size: int64(len(data)), Hash: digest(data), Base: "https://example.invalid/chunks"}
	if e := split(bytes.NewReader(data), func(_ int64, b []byte) error {
		m.Chunks = append(m.Chunks, Chunk{Hash: digest(b), Size: len(b)})
		return nil
	}); e != nil {
		t.Fatal(e)
	}
	dest, e := install(client(), dir, m, []string{src})
	if e != nil {
		t.Fatal(e)
	}
	got, e := os.ReadFile(dest)
	if e != nil || !bytes.Equal(got, data) {
		t.Fatal("bad output", e)
	}
	version, _ := installed(dir)
	if version != 2 {
		t.Fatal(version)
	}
}
func TestUnsafeURLs(t *testing.T) {
	for _, s := range []string{"http://example.org", "file:///tmp/a", "https://user@example.org", "https://example.org/?x=1"} {
		if secureURL(s) {
			t.Fatal(s)
		}
	}
}

func TestPublishedUpdate(t *testing.T) {
	if os.Getenv("CR_UPDATE_INTEGRATION") != "1" {
		t.Skip("requires published update")
	}
	key, err := os.ReadFile("update-key.pub")
	if err != nil {
		t.Fatal(err)
	}
	c := client()
	data, err := fetch(c, manifestMirror, 8<<20)
	if err != nil {
		t.Fatal(err)
	}
	m, err := verifyEnvelope(data, stringTrim(key))
	if err != nil {
		t.Fatal(err)
	}
	for _, ch := range []Chunk{m.Chunks[0], m.Chunks[len(m.Chunks)-1]} {
		b, err := fetchChunk(c, m.Base, ch)
		if err != nil || digest(b) != ch.Hash {
			t.Fatal("published chunk failed verification", err)
		}
	}
}

func TestLatestPublishedManifest(t *testing.T) {
	if os.Getenv("CR_UPDATE_INTEGRATION") != "1" {
		t.Skip("requires published update")
	}
	key, err := os.ReadFile("update-key.pub")
	if err != nil {
		t.Fatal(err)
	}
	publicKey = stringTrim(key)
	m, err := latestManifest(client())
	if err != nil || m.Version < 124 {
		t.Fatal("latest signed manifest unavailable", err)
	}
}
