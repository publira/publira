// Package imageprocessortest runs the image processing service, for the tests of
// code that calls it.
package imageprocessortest

import (
	"bytes"
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// BinaryEnv names the service [Start] runs, which `cargo build` leaves in
// target.
const BinaryEnv = "PUBLIRA_TEST_IMAGE_PROCESSOR"

// Service is a running image processing service.
type Service struct {
	URL string
	pid int
}

// Start runs the service until the test ends and answers its address. It skips
// the test when [BinaryEnv] names none, since building one takes a Rust
// toolchain.
func Start(t *testing.T) string {
	t.Helper()
	return StartService(t).URL
}

// StartService is [Start], with env added to the environment of the service and
// an answer that can be asked what the service has used.
func StartService(t *testing.T, env ...string) Service {
	t.Helper()
	binary := os.Getenv(BinaryEnv)
	if binary == "" {
		t.Skipf("%s names no image processing service to test against", BinaryEnv)
	}
	address := unusedAddress(t)
	cmd := exec.CommandContext(t.Context(), binary)
	cmd.Env = append(os.Environ(), "PUBLIRA_IMAGE_PROCESSOR_ADDR="+address, "PUBLIRA_TRACING_ENABLED=false")
	cmd.Env = append(cmd.Env, env...)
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
				return Service{URL: url, pid: cmd.Process.Pid}
			}
		}
		select {
		case <-ctx.Done():
			t.Fatal("the image processing service did not become ready")
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// PeakMemory is the most memory the service has held, in bytes.
func (s Service) PeakMemory(t *testing.T) uint64 {
	t.Helper()
	for line := range strings.Lines(s.proc(t, "status")) {
		if value, ok := strings.CutPrefix(line, "VmHWM:"); ok {
			kilobytes, err := strconv.ParseUint(strings.TrimSuffix(strings.TrimSpace(value), " kB"), 10, 64)
			if err != nil {
				t.Fatalf("read the peak memory of the service: %v", err)
			}
			return kilobytes << 10
		}
	}
	t.Fatal("the service has no peak memory")
	return 0
}

// CPUTime is the time the service has spent on every CPU together.
func (s Service) CPUTime(t *testing.T) time.Duration {
	t.Helper()
	// The name of the process, in parentheses, may hold spaces. The state is the
	// first field after it, and the user and the system time the 12th and 13th.
	stat := s.proc(t, "stat")
	fields := strings.Fields(stat[strings.LastIndex(stat, ")")+1:])
	var ticks uint64
	for _, field := range fields[11:13] {
		value, err := strconv.ParseUint(field, 10, 64)
		if err != nil {
			t.Fatalf("read the CPU time of the service: %v", err)
		}
		ticks += value
	}
	// Linux reports a tick as a hundredth of a second on every architecture.
	return time.Duration(ticks) * 10 * time.Millisecond
}

func (s Service) proc(t *testing.T, file string) string {
	t.Helper()
	data, err := os.ReadFile(fmt.Sprintf("/proc/%d/%s", s.pid, file))
	if err != nil {
		t.Fatalf("read what the service has used: %v", err)
	}
	return string(data)
}

// PNG decodes data, an image in contentType, into a PNG that keeps its samples
// and what says how they are read. It runs the to_png example of
// crates/image-codec, which `cargo test` builds beside the service.
func PNG(t *testing.T, contentType string, data []byte) []byte {
	t.Helper()
	decoder := filepath.Join(filepath.Dir(os.Getenv(BinaryEnv)), "examples", "to_png")
	cmd := exec.CommandContext(t.Context(), decoder, contentType)
	var output, message bytes.Buffer
	cmd.Stdin, cmd.Stdout, cmd.Stderr = bytes.NewReader(data), &output, &message
	if err := cmd.Run(); err != nil {
		t.Fatalf("decode %d bytes of %s: %v: %s", len(data), contentType, err, message.String())
	}
	return output.Bytes()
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
