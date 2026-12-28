package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Set these at build time. The private signing key never belongs in the client.
var publicKey = ""
var manifestURL = "https://cursorracing.vercel.app/updates/windows.json"

const manifestMirror = "https://raw.githubusercontent.com/notparthyt/cursorracing/main/public/updates/windows.json"

func stringTrim(b []byte) string { return strings.TrimSpace(string(b)) }
func secureURL(s string) bool {
	u, e := url.Parse(s)
	return e == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == ""
}
func client() *http.Client {
	return &http.Client{Timeout: 10 * time.Minute, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if r.URL.Scheme != "https" || len(via) >= 8 {
			return errors.New("unsafe redirect")
		}
		return nil
	}}
}
func fetch(c *http.Client, address string, limit int64) ([]byte, error) {
	if !secureURL(address) {
		return nil, errors.New("HTTPS required")
	}
	resp, e := c.Get(address)
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if e != nil {
		return nil, e
	}
	if int64(len(b)) > limit {
		return nil, errors.New("response too large")
	}
	return b, nil
}

func fetchChunk(c *http.Client, base string, ch Chunk) ([]byte, error) {
	if !secureURL(base) {
		return nil, errors.New("HTTPS required")
	}
	address := fmt.Sprintf("%s/part-%03d.bin", strings.TrimRight(base, "/"), ch.Part)
	req, e := http.NewRequest("GET", address, nil)
	if e != nil {
		return nil, e
	}
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", ch.Offset, ch.Offset+int64(ch.Size)-1))
	req.Header.Set("Accept-Encoding", "identity")
	resp, e := c.Do(req)
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent {
		return nil, fmt.Errorf("range request returned HTTP %d", resp.StatusCode)
	}
	var start, end, total int64
	if _, e = fmt.Sscanf(resp.Header.Get("Content-Range"), "bytes %d-%d/%d", &start, &end, &total); e != nil ||
		start != ch.Offset || end != ch.Offset+int64(ch.Size)-1 || total <= end {
		return nil, errors.New("invalid content range")
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, int64(ch.Size)+1))
	if e != nil {
		return nil, e
	}
	if len(b) != ch.Size {
		return nil, errors.New("invalid range length")
	}
	return b, nil
}
func installed(root string) (uint64, string) {
	entries, _ := os.ReadDir(root)
	var best uint64
	var path string
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".exe") {
			continue
		}
		n, err := strconv.ParseUint(strings.TrimSuffix(e.Name(), ".exe"), 10, 64)
		if err == nil && n > best {
			best = n
			path = filepath.Join(root, e.Name())
		}
	}
	return best, path
}

type location struct {
	path   string
	offset int64
	size   int
}

func indexFile(path string, index map[string]location) error {
	f, e := os.Open(path)
	if e != nil {
		return e
	}
	defer f.Close()
	return split(f, func(off int64, b []byte) error {
		index[digest(b)] = location{path, off, len(b)}
		return nil
	})
}
func install(c *http.Client, root string, m Manifest, sources []string, discover ...bool) (string, error) {
	index := map[string]location{}
	reportStage(scanning)
	for _, p := range sources {
		if p != "" {
			if e := indexFile(p, index); e != nil {
				fmt.Fprintln(os.Stderr, "Cannot reuse local file:", e)
			}
		}
	}
	if len(discover) > 0 && discover[0] {
		complete := func() bool {
			for _, ch := range m.Chunks {
				if loc, ok := index[ch.Hash]; !ok || loc.size != ch.Size {
					return false
				}
			}
			return true
		}
		if !complete() {
			for _, p := range payloadCandidates(payloadDrives()) {
				already := false
				for _, source := range sources {
					if samePath(p, source) {
						already = true
						break
					}
				}
				if !already {
					_ = indexFile(p, index)
				}
				if complete() {
					break
				}
			}
		}
	}
	f, e := os.CreateTemp(root, "download-*.partial")
	if e != nil {
		return "", e
	}
	temp := f.Name()
	defer os.Remove(temp)
	defer f.Close()
	hash := sha256.New()
	out := io.MultiWriter(f, hash)
	var written int64
	for _, ch := range m.Chunks {
		var b []byte
		if loc, ok := index[ch.Hash]; ok && loc.size == ch.Size {
			src, err := os.Open(loc.path)
			if err == nil {
				b = make([]byte, ch.Size)
				_, err = src.ReadAt(b, loc.offset)
				src.Close()
			}
			if err != nil || digest(b) != ch.Hash {
				b = nil
			}
		}
		if b == nil {
			b, e = fetchChunk(c, m.Base, ch)
			if e != nil {
				return "", e
			}
			if len(b) != ch.Size || digest(b) != ch.Hash {
				return "", errors.New("download failed integrity check")
			}
		}
		if _, e = out.Write(b); e != nil {
			return "", e
		}
		if reportProgress != nil {
			written += int64(len(b))
			reportProgress(int(written), int(m.Size))
		}
	}
	reportStage(verifying)
	if hex.EncodeToString(hash.Sum(nil)) != m.Hash {
		return "", errors.New("complete update failed integrity check")
	}
	if e = f.Sync(); e != nil {
		return "", e
	}
	if e = f.Close(); e != nil {
		return "", e
	}
	dest := filepath.Join(root, strconv.FormatUint(m.Version, 10)+".exe")
	if e = os.Rename(temp, dest); e != nil {
		return "", e
	}
	return dest, nil
}

const (
	checking = iota
	scanning
	verifying
	unavailable
)

var reportProgress func(int, int)
var reportStatus func(int)

func reportStage(stage int) {
	if reportStatus != nil {
		reportStatus(stage)
	}
}

// A cached site deployment can lag behind the repository. Both sources are
// independently verified before selecting the newest signed manifest.
func latestManifest(c *http.Client) (Manifest, error) {
	var best Manifest
	var lastErr error
	for _, source := range []string{manifestURL, manifestMirror} {
		data, err := fetch(c, source, 8<<20)
		if err != nil {
			lastErr = err
			continue
		}
		m, err := verifyEnvelope(data, publicKey)
		if err != nil {
			lastErr = err
			continue
		}
		if m.Version > best.Version {
			best = m
		}
	}
	if best.Version == 0 {
		if lastErr == nil {
			lastErr = errors.New("No valid update manifest")
		}
		return Manifest{}, lastErr
	}
	return best, nil
}

func prepare(root, seed string, offline bool) (string, error) {
	if e := os.MkdirAll(root, 0700); e != nil {
		return "", e
	}
	reportStage(checking)
	version, game := installed(root)
	if !offline {
		c := client()
		check := client()
		check.Timeout = 12 * time.Second
		m, e := latestManifest(check)
		if e == nil && m.Version > version {
			var updated string
			updated, e = install(c, root, m, []string{game, seed}, true)
			if e == nil {
				game = updated
			}
		}
		if e != nil {
			if game != "" {
				reportStage(unavailable)
			}
			fmt.Fprintln(os.Stderr, "Update unavailable:", e)
		}
	}
	if game == "" {
		return "", errors.New("No installed game. Connect to the internet and retry.")
	}
	return game, nil
}

func run() error {
	seed := flag.String("seed", "", "Existing CursorRacing executable to reuse for matching chunks")
	offline := flag.Bool("offline", false, "Launch installed game without checking for updates")
	configure := flag.Bool("configure", false, "Open the graphical installer to change the game folder")
	flag.Parse()
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		return errors.New("LOCALAPPDATA missing")
	}
	config := filepath.Join(local, "CursorRacing", "install.json")
	legacy := filepath.Join(local, "CursorRacing", "versions")
	root, err := readRoot(config)
	var game string
	if err != nil || *configure {
		initial := legacy
		if err == nil {
			initial = root
		}
		game, err = setup(config, initial, legacy, *seed, *offline)
		if err != nil {
			return err
		}
		if game == "" {
			return nil
		}
	} else {
		game, err = launchWithProgress(config, root, *seed, *offline)
		if err != nil {
			return err
		}
	}
	cmd := exec.Command(game, flag.Args()...)
	cmd.Dir = filepath.Dir(game)
	return cmd.Run()
}
func main() {
	if len(os.Args) > 1 && os.Args[1] == "pack" {
		fs := flag.NewFlagSet("pack", flag.ExitOnError)
		exe := fs.String("exe", "", "Packed Rust game executable")
		out := fs.String("out", "", "Output directory")
		base := fs.String("base", "", "HTTPS chunk directory URL")
		key := fs.String("key", "", "Base64 Ed25519 private key file")
		version := fs.Uint64("version", 0, "Monotonically increasing release number")
		fs.Parse(os.Args[2:])
		if e := pack(*exe, *out, *base, *key, *version); e != nil {
			fmt.Fprintln(os.Stderr, e)
			os.Exit(1)
		}
		return
	}
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, e)
		showError(e.Error())
		os.Exit(1)
	}
}
