// A simple media server for Home Assistant add-ons.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/kelseyhightower/envconfig"

	"github.com/skomp/media_http_ingress/server"
)

type Config struct {
	Port        int    `envconfig:"PORT" default:"8099"`
	MediaRoot   string `envconfig:"MEDIA_ROOT" default:"/media"`
	IngressOnly bool   `envconfig:"INGRESS_ONLY" default:"false"`
}

func LoadConfig() (Config, error) {
	var cfg Config
	err := envconfig.Process("", &cfg)
	return cfg, err
}

var mediaRoot string

type Entry struct {
	Name  string    `json:"name"`
	IsDir bool      `json:"is_dir"`
	Size  int64     `json:"size,omitempty"`
	Mtime time.Time `json:"mtime"`
	Mime  string    `json:"mime,omitempty"`
}

func main() {
	cfg, err := LoadConfig()
	if err != nil {
		log.Fatalf("config error: %v", err)
	}
	mediaRoot = cfg.MediaRoot

	webFS, err := fs.Sub(server.EmbeddedWeb, "web")
	if err != nil {
		log.Fatalf("embed fs: %v", err)
	}

	mux := http.NewServeMux()

	mux.Handle("/assets/", http.StripPrefix("/assets/", http.FileServer(http.FS(webFS))))

	// UI (keep it simple at first)
	mux.HandleFunc("/", serveIndex(webFS))

	// API
	mux.HandleFunc("/api/list", handleList)

	// File serving
	mux.HandleFunc("/f/", handleFile)

	// Optional: restrict to ingress source IP
	handler := http.Handler(mux)
	if cfg.IngressOnly {
		handler = ingressOnly(mux)
	}

	addr := fmt.Sprintf(":%d", cfg.Port)
	log.Printf("Listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, handler))
}

// ---- middleware ----

func ingressOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// If you only rely on "ports: {}", you can omit this check.
		// Keeping it matches the nginx allow/deny pattern.
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err == nil && host != "172.30.32.2" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ---- UI ----

func serveIndex(webFS fs.FS) func(w http.ResponseWriter, _ *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) {
		fmt.Println("Serving index for", r.URL.Path)
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		b, err := fs.ReadFile(webFS, "index.html")
		if err != nil {
			http.Error(w, "index missing", 500)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(200)
		w.Write(b)
	}
}

// ---- API ----

func handleList(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if p == "" {
		p = "/"
	}
	fsPath, err := safeJoin(mediaRoot, p)
	if err != nil {
		http.Error(w, "bad path", http.StatusBadRequest)
		return
	}

	ents, err := os.ReadDir(fsPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}

	out := make([]Entry, 0, len(ents))
	for _, de := range ents {
		info, err := de.Info()
		if err != nil {
			continue
		}
		e := Entry{
			Name:  de.Name(),
			IsDir: de.IsDir(),
			Mtime: info.ModTime(),
		}
		if !e.IsDir {
			e.Size = info.Size()
			ext := strings.ToLower(filepath.Ext(de.Name()))
			e.Mime = mime.TypeByExtension(ext)
			println("Determined MIME type for", de.Name(), "as", e.Mime)
			if e.Mime == "" {
				e.Mime = "application/octet-stream"
			}
		}
		out = append(out, e)
	}

	resp := map[string]any{
		"path":    p,
		"entries": out,
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(resp)
}

// ---- file serving ----

func handleFile(w http.ResponseWriter, r *http.Request) {
	// /f/<path>
	reqPath := strings.TrimPrefix(r.URL.Path, "/f")
	if reqPath == "" {
		http.Error(w, "missing path", http.StatusBadRequest)
		return
	}
	fsPath, err := safeJoin(mediaRoot, reqPath)
	if err != nil {
		http.Error(w, "bad path", http.StatusBadRequest)
		return
	}

	f, err := os.Open(fsPath)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	// Let ServeContent handle Range requests (video seeking)
	http.ServeContent(w, r, st.Name(), st.ModTime(), f)
}

// ---- helpers ----

// safeJoin prevents path traversal outside mediaRoot.
func safeJoin(root, userPath string) (string, error) {
	clean := path.Clean("/" + userPath) // force absolute-ish
	if strings.Contains(clean, "..") {
		return "", errors.New("invalid path")
	}
	full := filepath.Join(root, filepath.FromSlash(clean))
	// Double-check prefix safety
	absRoot, _ := filepath.Abs(root)
	absFull, _ := filepath.Abs(full)
	if !strings.HasPrefix(absFull, absRoot+string(os.PathSeparator)) && absFull != absRoot {
		return "", errors.New("escape attempt")
	}
	return absFull, nil
}
