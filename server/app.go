// Package server contains the server implementation for the application.
package server

import (
	"embed"
)

// EmbeddedWeb variable contains all files located in the web directory.
//
//go:embed web/*
var EmbeddedWeb embed.FS
