package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// startProbed serves /livez and /readyz with the statuses given on every
// interface, as the processes do by default, and returns its address.
func startProbed(t *testing.T, livez, readyz int) string {
	t.Helper()
	mux := http.NewServeMux()
	for path, status := range map[string]int{"/livez": livez, "/readyz": readyz} {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
			_, _ = w.Write([]byte("answer of " + path))
		})
	}
	listener, err := net.Listen("tcp", ":0") //nolint:gosec // every interface is the case under test
	if err != nil {
		t.Fatal(err)
	}
	srv := &httptest.Server{Listener: listener, Config: &http.Server{Handler: mux}} //nolint:gosec // answers this test alone
	srv.Start()
	t.Cleanup(srv.Close)
	_, port, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	return ":" + port
}

func TestHealthcheckAsksTheProcessesNamed(t *testing.T) {
	ready := startProbed(t, http.StatusOK, http.StatusOK)
	unready := startProbed(t, http.StatusOK, http.StatusServiceUnavailable)

	for _, tc := range []struct {
		name           string
		server, worker string
		args           []string
		code           int
		stderr         string
	}{
		{"a ready server", ready, unready, []string{"server"}, 0, ""},
		{"a ready worker", unready, ready, []string{"worker"}, 0, ""},
		{"both ready", ready, ready, []string{"server", "worker"}, 0, ""},
		{"an unready worker beside a ready server", ready, unready, []string{"server", "worker"}, 1, "answered 503 Service Unavailable: answer of /readyz"},
		{"an unready server that is alive", unready, ready, []string{"--livez", "server"}, 0, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("PUBLIRA_PUBLIC_API_ADDR", tc.server)
			t.Setenv("PUBLIRA_WORKER_ADDR", tc.worker)
			var stderr strings.Builder
			if code := run(append([]string{"healthcheck"}, tc.args...), &stderr); code != tc.code {
				t.Fatalf("exit code = %d, want %d; stderr = %q", code, tc.code, stderr.String())
			}
			if tc.stderr == "" && stderr.String() != "" || !strings.Contains(stderr.String(), tc.stderr) {
				t.Fatalf("stderr = %q, want %q", stderr.String(), tc.stderr)
			}
		})
	}
}

func TestHealthcheckFailsWhenNothingListens(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := listener.Addr().String()
	_ = listener.Close()
	t.Setenv("PUBLIRA_PUBLIC_API_ADDR", addr)

	var stderr strings.Builder
	if code := run([]string{"healthcheck", "server"}, &stderr); code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	if !strings.Contains(stderr.String(), "/readyz of "+addr) {
		t.Fatalf("stderr = %q, want the address asked", stderr.String())
	}
}
