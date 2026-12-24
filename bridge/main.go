package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	listen      = "127.0.0.1:47802"
	siteOrigin  = "https://szkocot.github.io"
	dialTimeout = 3 * time.Second
	ioTimeout   = 3 * time.Second
	streamIdle  = 10 * time.Second
)

type dialFunc func(context.Context, string, string) (net.Conn, error)

type bridge struct {
	token, devOrigin string
	dial             dialFunc
	streams          chan struct{}
	// The one loopback address that may be dialed, "" for none: other local services must stay out of reach.
	adbForward string
}

func newBridge(token, devOrigin string, dial dialFunc) *bridge {
	if dial == nil {
		dial = (&net.Dialer{Timeout: dialTimeout}).DialContext
	}
	return &bridge{token: token, devOrigin: devOrigin, dial: dial, streams: make(chan struct{}, 4)}
}

func (b *bridge) destination(raw string) string {
	host, port, hasPort := strings.Cut(raw, ":")
	ip, err := netip.ParseAddr(host)
	if err != nil || !ip.Is4() || (!ip.IsPrivate() && !ip.IsLoopback()) {
		return ""
	}
	if !hasPort {
		port = "47800"
	}
	if !validPort(port) {
		return ""
	}
	addr := net.JoinHostPort(ip.String(), port)
	if ip.IsLoopback() && addr != b.adbForward {
		return ""
	}
	return addr
}

func validPort(port string) bool {
	if port == "" || strings.IndexFunc(port, func(c rune) bool { return c < '0' || c > '9' }) != -1 {
		return false
	}
	p, err := strconv.ParseUint(port, 10, 16)
	return err == nil && p != 0
}

func validDevOrigin(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || raw != u.Scheme+"://"+u.Host {
		return false
	}
	host := u.Hostname()
	if host != "localhost" && host != "127.0.0.1" && host != "::1" {
		return false
	}
	base := host
	if host == "::1" {
		base = "[::1]"
	}
	return u.Host == base || validPort(u.Port())
}

func (b *bridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Add("Vary", "Origin")
	if r.Host != listen {
		http.Error(w, "Forbidden host", http.StatusForbidden)
		return
	}
	origins := r.Header.Values("Origin")
	origin := r.Header.Get("Origin")
	if len(origins) > 1 || (len(origins) == 1 && (origin == "" || (origin != siteOrigin && origin != b.devOrigin))) {
		http.Error(w, "Forbidden origin", http.StatusForbidden)
		return
	}
	if origin != "" {
		h.Set("Access-Control-Allow-Origin", origin)
		h.Set("Access-Control-Expose-Headers", "X-Cast-Nonce")
	}
	if r.URL.Path != "/v1/health" && r.URL.Path != "/v1/stream" {
		http.NotFound(w, r)
		return
	}
	if r.Method == http.MethodOptions {
		h.Add("Vary", "Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network")
		// The browser sends the requested header name, not the pairing token, during preflight.
		if origin == "" || r.Header.Get("Access-Control-Request-Method") != "GET" ||
			!strings.EqualFold(strings.TrimSpace(r.Header.Get("Access-Control-Request-Headers")), "Authorization") {
			http.Error(w, "Forbidden preflight", http.StatusForbidden)
			return
		}
		h.Set("Access-Control-Allow-Headers", "Authorization")
		h.Set("Access-Control-Allow-Methods", "GET")
		if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
			h.Set("Access-Control-Allow-Private-Network", "true")
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != "GET" {
		h.Set("Allow", "GET, OPTIONS")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	a := r.Header.Values("Authorization")
	if len(a) != 1 || subtle.ConstantTimeCompare([]byte(a[0]), []byte("Bearer "+b.token)) != 1 {
		h.Set("WWW-Authenticate", `Bearer realm="TinkerGlass bridge"`)
		http.Error(w, "Bridge token required", http.StatusUnauthorized)
		return
	}
	if r.URL.Path == "/v1/health" {
		h.Set("Content-Type", "application/json")
		io.WriteString(w, "{\"ok\":true}\n")
		return
	}
	target, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(target) != 1 || len(target["address"]) != 1 {
		http.Error(w, "Specify one private IPv4 address", http.StatusBadRequest)
		return
	}
	addr := b.destination(target.Get("address"))
	if addr == "" {
		http.Error(w, "Specify one private IPv4 address", http.StatusBadRequest)
		return
	}
	select {
	case b.streams <- struct{}{}:
		defer func() { <-b.streams }()
	default:
		http.Error(w, "Too many active streams", http.StatusTooManyRequests)
		return
	}
	b.stream(w, r, addr)
}

func send(c net.Conn, p []byte, timeout time.Duration) error {
	if err := c.SetWriteDeadline(time.Now().Add(timeout)); err != nil {
		return err
	}
	n, err := c.Write(p)
	if err == nil && n != len(p) {
		return io.ErrShortWrite
	}
	return err
}

func (b *bridge) stream(w http.ResponseWriter, r *http.Request, addr string) {
	ctx, stopDial := context.WithTimeout(r.Context(), dialTimeout)
	c, err := b.dial(ctx, "tcp4", addr)
	stopDial()
	if err != nil {
		http.Error(w, "Couldn't reach Screen Cast", http.StatusBadGateway)
		return
	}
	defer c.Close()
	helo := [28]byte{0, 0, 0, 24, 'H', 'E', 'L', 'O', 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 1}
	for binary.BigEndian.Uint32(helo[12:16]) == 0 {
		if _, err := rand.Read(helo[12:16]); err != nil {
			http.Error(w, "Couldn't start stream", http.StatusInternalServerError)
			return
		}
	}
	if err := send(c, helo[:], ioTimeout); err != nil {
		http.Error(w, "Couldn't start Screen Cast", http.StatusBadGateway)
		return
	}

	stop := make(chan struct{})
	finished := make(chan struct{})
	started := time.Now()
	go func() {
		defer close(finished)
		defer c.Close() // Also unblocks a pending read when the browser cancels.
		defer send(c, []byte{0, 0, 0, 4, 'Q', 'U', 'I', 'T'}, 250*time.Millisecond)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-r.Context().Done():
				return
			case tick := <-ticker.C:
				p := [16]byte{0, 0, 0, 12, 'P', 'I', 'N', 'G'}
				binary.BigEndian.PutUint64(p[8:], uint64(tick.Sub(started).Microseconds()))
				if err := send(c, p[:], ioTimeout); err != nil {
					return
				}
			}
		}
	}()
	defer func() { close(stop); <-finished }()

	ctl := http.NewResponseController(w)
	// Refresh the write deadline per chunk rather than limiting the whole session's duration.
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("X-Cast-Nonce", strconv.FormatUint(uint64(binary.BigEndian.Uint32(helo[12:16])), 10))
	ctl.SetWriteDeadline(time.Now().Add(ioTimeout))
	if err := ctl.Flush(); err != nil {
		return
	}
	buf := make([]byte, 64<<10)
	for r.Context().Err() == nil {
		if err := c.SetReadDeadline(time.Now().Add(streamIdle)); err != nil {
			return
		}
		n, e := c.Read(buf)
		if n > 0 {
			ctl.SetWriteDeadline(time.Now().Add(ioTimeout))
			if _, err := w.Write(buf[:n]); err != nil {
				return
			}
			if err := ctl.Flush(); err != nil {
				return
			}
		}
		if e != nil {
			return
		}
	}
}

func main() {
	devOrigin := flag.String("dev-origin", "", "also allow this exact loopback origin (e.g. http://localhost:5173)")
	adbForward := flag.Uint("adb-forward", 0, "also allow 127.0.0.1 at exactly this port, the local end of adb forward (e.g. 47800)")
	flag.Parse()
	if *adbForward > 65535 {
		log.Fatal("-adb-forward must be a port from 1 to 65535")
	}
	if *devOrigin != "" && !validDevOrigin(*devOrigin) {
		log.Fatal("-dev-origin must be an exact http(s) loopback origin")
	}
	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		log.Fatal(err)
	}
	token := base64.RawURLEncoding.EncodeToString(secret[:])
	l, err := net.Listen("tcp4", listen)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("TinkerGlass bridge listening at http://%s", listen)
	log.Printf("Copy this token into the TinkerGlass web viewer: %s", token)
	b := newBridge(token, *devOrigin, nil)
	if *adbForward != 0 {
		b.adbForward = fmt.Sprintf("127.0.0.1:%d", *adbForward)
		log.Printf("Also allowing %s, for adb forward", b.adbForward)
	}
	s := &http.Server{Handler: b, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second,
		WriteTimeout: 5 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 8 << 10}
	if err := s.Serve(l); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
