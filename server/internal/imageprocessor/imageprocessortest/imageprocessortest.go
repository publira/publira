// Package imageprocessortest runs the image processing service, for the tests of
// code that calls it.
package imageprocessortest

import (
	"context"
	"net"
	"net/http"
	"os"
	"os/exec"
	"testing"
	"time"
)

// BinaryEnv names the service [Start] runs, which `cargo build` leaves in
// image-server/target.
const BinaryEnv = "PUBLIRA_TEST_IMAGE_PROCESSOR"

// Start runs the service until the test ends and answers its address. It skips
// the test when [BinaryEnv] names none, since building one takes a Rust
// toolchain.
func Start(t *testing.T) string {
	t.Helper()
	binary := os.Getenv(BinaryEnv)
	if binary == "" {
		t.Skipf("%s names no image processing service to test against", BinaryEnv)
	}
	address := unusedAddress(t)
	cmd := exec.CommandContext(t.Context(), binary)
	cmd.Env = append(os.Environ(), "PUBLIRA_IMAGE_PROCESSOR_ADDR="+address, "PUBLIRA_TRACING_ENABLED=false")
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatalf("start the image processing service: %v", err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	})

	url := "http://" + address
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url+"/readyz", nil)
		if err != nil {
			t.Fatal(err)
		}
		if res, err := http.DefaultClient.Do(req); err == nil {
			_ = res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return url
			}
		}
		select {
		case <-ctx.Done():
			t.Fatal("the image processing service did not become ready")
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// unusedAddress is a loopback address nothing listens on any more.
func unusedAddress(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close() //nolint:errcheck
	return listener.Addr().String()
}
