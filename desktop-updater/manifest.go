package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

const minChunk = 1 << 20
const maxChunk = 8 << 20
const window = 64

type Chunk struct {
	Hash   string `json:"hash"`
	Size   int    `json:"size"`
	Part   int    `json:"part"`
	Offset int64  `json:"offset"`
}
type Manifest struct {
	Version uint64  `json:"version"`
	Size    int64   `json:"size"`
	Hash    string  `json:"hash"`
	Base    string  `json:"base"`
	Chunks  []Chunk `json:"chunks"`
}
type Envelope struct {
	Payload   string `json:"payload"`
	Signature string `json:"signature"`
}

func digest(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }
func validHash(s string) bool {
	b, err := hex.DecodeString(s)
	return err == nil && len(b) == 32 && hex.EncodeToString(b) == s
}

// Rolling polynomial over a 64-byte window makes boundaries independent of
// earlier file offsets. The maximum bounds memory and download size.
func split(r io.Reader, visit func(int64, []byte) error) error {
	buf := make([]byte, 64<<10)
	chunk := make([]byte, 0, maxChunk)
	var ring [window]byte
	var h, power uint64 = 0, 1
	for i := 0; i < window; i++ {
		power *= 257
	}
	pos, filled := 0, 0
	var offset int64
	for {
		n, err := r.Read(buf)
		for _, b := range buf[:n] {
			if filled == window {
				h -= uint64(ring[pos]) * power
			} else {
				filled++
			}
			ring[pos] = b
			pos = (pos + 1) % window
			h = h*257 + uint64(b)
			chunk = append(chunk, b)
			if len(chunk) >= minChunk && (h&((1<<22)-1) == 0 || len(chunk) >= maxChunk) {
				if e := visit(offset, chunk); e != nil {
					return e
				}
				offset += int64(len(chunk))
				chunk = chunk[:0]
				h = 0
				pos = 0
				filled = 0
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	if len(chunk) > 0 {
		return visit(offset, chunk)
	}
	return nil
}
func verifyEnvelope(data []byte, key string) (Manifest, error) {
	var m Manifest
	var e Envelope
	pub, err := base64.StdEncoding.DecodeString(key)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return m, errors.New("invalid update public key")
	}
	if err = json.Unmarshal(data, &e); err != nil {
		return m, err
	}
	payload, err := base64.StdEncoding.DecodeString(e.Payload)
	if err != nil {
		return m, err
	}
	sig, err := base64.StdEncoding.DecodeString(e.Signature)
	if err != nil || !ed25519.Verify(pub, payload, sig) {
		return m, errors.New("invalid update signature")
	}
	if err = json.Unmarshal(payload, &m); err != nil {
		return m, err
	}
	if m.Version == 0 || m.Size <= 0 || m.Size > 16<<30 || !validHash(m.Hash) || len(m.Chunks) == 0 || len(m.Chunks) > 20000 || !secureURL(m.Base) {
		return m, errors.New("invalid update manifest")
	}
	var size int64
	for _, c := range m.Chunks {
		if !validHash(c.Hash) || c.Size <= 0 || c.Size > maxChunk || c.Part < 0 || c.Part > 1000 || c.Offset < 0 || c.Offset > partSize-int64(c.Size) {
			return m, errors.New("invalid chunk")
		}
		size += int64(c.Size)
	}
	if size != m.Size {
		return m, errors.New("invalid update size")
	}
	return m, nil
}

const partSize int64 = 512 << 20

// pack creates release parts and a signed manifest. The signing
// key is supplied by the release owner as a base64 Ed25519 private key file.
func pack(exe, out, base, keyFile string, version uint64) error {
	if !secureURL(base) || version == 0 {
		return errors.New("HTTPS base and positive version required")
	}
	raw, err := os.ReadFile(keyFile)
	if err != nil {
		return err
	}
	key, err := base64.StdEncoding.DecodeString(stringTrim(raw))
	if err != nil || len(key) != ed25519.PrivateKeySize {
		return errors.New("invalid signing key")
	}
	f, err := os.Open(exe)
	if err != nil {
		return err
	}
	defer f.Close()
	if err = os.MkdirAll(out, 0755); err != nil {
		return err
	}
	whole := sha256.New()
	m := Manifest{Version: version, Base: base}
	var part *os.File
	var offset int64
	partNumber := -1
	defer func() {
		if part != nil {
			part.Close()
		}
	}()
	err = split(f, func(_ int64, b []byte) error {
		if part == nil || offset+int64(len(b)) > partSize {
			if part != nil {
				if err := part.Close(); err != nil {
					return err
				}
			}
			partNumber++
			part, err = os.Create(filepath.Join(out, fmt.Sprintf("part-%03d.bin", partNumber)))
			if err != nil {
				return err
			}
			offset = 0
		}
		hash := digest(b)
		whole.Write(b)
		m.Size += int64(len(b))
		m.Chunks = append(m.Chunks, Chunk{Hash: hash, Size: len(b), Part: partNumber, Offset: offset})
		_, err := part.Write(b)
		offset += int64(len(b))
		return err
	})
	if err != nil {
		return err
	}
	m.Hash = hex.EncodeToString(whole.Sum(nil))
	payload, err := json.Marshal(m)
	if err != nil {
		return err
	}
	env := Envelope{base64.StdEncoding.EncodeToString(payload), base64.StdEncoding.EncodeToString(ed25519.Sign(key, payload))}
	data, err := json.Marshal(env)
	if err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(out, "windows.json"), data, 0644); err != nil {
		return err
	}
	fmt.Printf("Prepared version %d, %d bytes, %d chunks\n", version, m.Size, len(m.Chunks))
	return nil
}
