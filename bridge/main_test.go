package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func TestDestination(t *testing.T) {
	b := newBridge("test-token", "", nil)
	for in, want := range map[string]string{
		"10.0.0.1": "10.0.0.1:47800", "172.16.0.1:1": "172.16.0.1:1", "172.31.0.1": "172.31.0.1:47800",
		"192.168.4.1:65535": "192.168.4.1:65535", "169.254.0.1": "", "169.254.169.254": "",
		"127.0.0.1": "", "127.0.0.1:47800": "", "127.0.0.1:22": "", "localhost": "", "172.15.0.1": "", "172.32.0.1": "", "::1": "", "1.1.1.1": "", "100.64.0.1": "",
		"192.168.4.1:": "", "192.168.4.1:0": "", "192.168.4.1:65536": "", "192.168.4.1:-1": "",
		"192.168.4.1:+1": "", "192.168.004.1": "", "192.168.4.1/path": "", "192.168.4.1@8.8.8.8": "",
	} {
		if got := b.destination(in); got != want {
			t.Errorf("%s: got %q want %q", in, got, want)
		}
	}
}

func TestAdbForward(t *testing.T) {
	b := newBridge("test-token", "", func(context.Context, string, string) (net.Conn, error) {
		t.Fatal("unexpected dial")
		return nil, nil
	})
	b.adbForward = "127.0.0.1:5000"
	for in, want := range map[string]string{
		"127.0.0.1:5000": "127.0.0.1:5000", "192.168.4.1": "192.168.4.1:47800",
		"127.0.0.1": "", "127.0.0.1:47800": "", "127.0.0.1:47802": "", "127.0.0.1:22": "", "127.0.0.2:5000": "", "localhost:5000": "", "8.8.8.8:5000": "",
	} {
		if got := b.destination(in); got != want {
			t.Errorf("%s: got %q want %q", in, got, want)
		}
	}
	// The token and origin checks come before the forward is dialed.
	for _, c := range []struct {
		origin, auth string
		want         int
	}{{siteOrigin, "Bearer wrong", 401}, {"https://evil.example", "Bearer test-token", 403}} {
		w := httptest.NewRecorder()
		b.ServeHTTP(w, request("GET", "/v1/stream?address=127.0.0.1:5000", listen, c.origin, c.auth))
		if w.Code != c.want {
			t.Errorf("%s %s: got %d want %d", c.origin, c.auth, w.Code, c.want)
		}
	}
}

func request(method, path, host, origin, auth string) *http.Request {
	r := httptest.NewRequest(method, "http://"+host+path, nil)
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	if auth != "" {
		r.Header.Set("Authorization", auth)
	}
	return r
}

func TestGate(t *testing.T) {
	b := newBridge("test-token", "", func(context.Context, string, string) (net.Conn, error) {
		t.Fatal("unexpected dial")
		return nil, nil
	})
	for _, c := range []struct {
		name, method, path, host, origin, auth string
		want                                   int
	}{
		{"health", "GET", "/v1/health", listen, siteOrigin, "Bearer test-token", 200},
		{"curl", "GET", "/v1/health", listen, "", "Bearer test-token", 200},
		{"rebind", "GET", "/v1/health", "evil.example:47802", siteOrigin, "Bearer test-token", 403},
		{"bad origin", "GET", "/v1/health", listen, "https://evil.example", "Bearer test-token", 403},
		{"null origin", "GET", "/v1/health", listen, "null", "Bearer test-token", 403},
		{"missing token", "GET", "/v1/health", listen, siteOrigin, "", 401},
		{"wrong token", "GET", "/v1/health", listen, siteOrigin, "Bearer wrong", 401},
		{"query token", "GET", "/v1/health?token=test-token", listen, siteOrigin, "", 401},
		{"method", "POST", "/v1/health", listen, siteOrigin, "Bearer test-token", 405},
		{"SSRF", "GET", "/v1/stream?address=8.8.8.8", listen, siteOrigin, "Bearer test-token", 400},
		{"loopback by default", "GET", "/v1/stream?address=127.0.0.1:47800", listen, siteOrigin, "Bearer test-token", 400},
		{"duplicate target", "GET", "/v1/stream?address=10.0.0.1&address=10.0.0.2", listen, siteOrigin, "Bearer test-token", 400},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			b.ServeHTTP(w, request(c.method, c.path, c.host, c.origin, c.auth))
			if w.Code != c.want {
				t.Fatalf("got %d want %d", w.Code, c.want)
			}
			if c.name == "health" && (w.Header().Get("Access-Control-Allow-Origin") != siteOrigin || w.Body.String() != "{\"ok\":true}\n") {
				t.Fatal(w.Header(), w.Body.String())
			}
			if c.name == "bad origin" && w.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatal(w.Header())
			}
		})
	}
}

func TestPreflight(t *testing.T) {
	b := newBridge("test-token", "", nil)
	for _, origin := range []string{siteOrigin, "https://not-allowed.example", ""} {
		r := request("OPTIONS", "/v1/stream?address=192.168.4.1", listen, origin, "")
		r.Header.Set("Access-Control-Request-Method", "GET")
		r.Header.Set("Access-Control-Request-Headers", "authorization")
		r.Header.Set("Access-Control-Request-Private-Network", "true")
		w := httptest.NewRecorder()
		b.ServeHTTP(w, r)
		if origin == siteOrigin {
			if w.Code != 204 || w.Header().Get("Access-Control-Allow-Private-Network") != "true" || w.Header().Get("Access-Control-Allow-Headers") != "Authorization" {
				t.Fatal(w.Code, w.Header())
			}
		} else if w.Code != 403 {
			t.Fatal(w.Code, w.Header())
		}
	}
}

func TestStream(t *testing.T) {
	client, device := net.Pipe()
	defer device.Close()
	device.SetDeadline(time.Now().Add(4 * time.Second))
	b := newBridge("test-token", "", func(_ context.Context, network, addr string) (net.Conn, error) {
		if network != "tcp4" || addr != "192.168.4.1:47800" {
			return nil, fmt.Errorf("unexpected dial %s %s", network, addr)
		}
		return client, nil
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		b.ServeHTTP(w, request("GET", "/v1/stream?address=192.168.4.1", listen, siteOrigin, "Bearer test-token").WithContext(ctx))
		close(done)
	}()
	helo := make([]byte, 28)
	if _, err := io.ReadFull(device, helo); err != nil {
		t.Fatal(err)
	}
	nonce := binary.BigEndian.Uint32(helo[12:16])
	if nonce == 0 || !bytes.Equal(helo[:12], []byte{0, 0, 0, 24, 'H', 'E', 'L', 'O', 0, 0, 0, 5}) ||
		!bytes.Equal(helo[16:], []byte{0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0}) {
		t.Fatalf("bad HELO %x", helo)
	}
	payload := []byte{99, 17, 0, 255, 'I', 'N', 'F', 'O', 1, 2, 3, 4}
	if _, err := device.Write(payload); err != nil {
		t.Fatal(err)
	}
	ping := make([]byte, 16)
	if _, err := io.ReadFull(device, ping); err != nil || !bytes.Equal(ping[:8], []byte{0, 0, 0, 12, 'P', 'I', 'N', 'G'}) {
		t.Fatal(err, ping)
	}
	cancel()
	quit := make([]byte, 8)
	if _, err := io.ReadFull(device, quit); err != nil || !bytes.Equal(quit, []byte{0, 0, 0, 4, 'Q', 'U', 'I', 'T'}) {
		t.Fatal(err, quit)
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("cancel did not release stream")
	}
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), payload) || w.Header().Get("X-Cast-Nonce") != strconv.FormatUint(uint64(nonce), 10) || w.Header().Get("Access-Control-Expose-Headers") != "X-Cast-Nonce" {
		t.Fatal(w.Code, w.Header(), w.Body.Bytes())
	}
}

func TestStreamLimit(t *testing.T) {
	b := newBridge("test-token", "", nil)
	for i := 0; i < 4; i++ {
		b.streams <- struct{}{}
	}
	w := httptest.NewRecorder()
	b.ServeHTTP(w, request("GET", "/v1/stream?address=192.168.4.1", listen, siteOrigin, "Bearer test-token"))
	if w.Code != 429 {
		t.Fatal(w.Code)
	}
}

func TestDevOrigin(t *testing.T) {
	for _, good := range []string{"http://127.0.0.1:5173", "http://localhost:5173", "https://[::1]:5173"} {
		if !validDevOrigin(good) {
			t.Error(good)
		}
	}
	for _, bad := range []string{"*", "http://10.0.0.1", "http://localhost/", "http://localhost:99999", "https://user@localhost:5173", "http://0.0.0.0", "http://localhost:5173?", "http://localhost:5173#"} {
		if validDevOrigin(bad) {
			t.Error(bad)
		}
	}
}
