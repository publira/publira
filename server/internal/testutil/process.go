package testutil

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"sync"
	"syscall"
	"testing"
	"time"
)

// mainChildArg marks a test binary that [StartMain] or [RunMain] re-executed
// to run the command's main instead of its tests.
const mainChildArg = "-publira.run-main"

// RunMainIfChild runs main and reports true when this test binary is such a
// child. A command's TestMain calls it first, so the child sees os.Args as the
// command itself would: its own path followed by the arguments it was given.
func RunMainIfChild(main func()) bool {
	if len(os.Args) < 2 || os.Args[1] != mainChildArg {
		return false
	}
	os.Args = append([]string{os.Args[0]}, os.Args[2:]...)
	main()
	return true
}

// Process is a command started by [StartMain].
type Process struct {
	cmd    *exec.Cmd
	output *SyncBuffer
	done   chan struct{}
	err    error
}

// Output returns everything the process has written so far.
func (p *Process) Output() string { return p.output.String() }

// StartMain starts the current test binary's command in a child process whose
// environment is env and nothing else, so no variable of the test's own
// environment can stand in for one the command needs. The process is stopped
// with SIGTERM when the test ends.
func StartMain(t *testing.T, env []string, args ...string) *Process {
	t.Helper()
	cmd, output := mainCommand(t, env, args)
	if err := cmd.Start(); err != nil {
		t.Fatalf("start %s: %v", os.Args[0], err)
	}
	p := &Process{cmd: cmd, output: output, done: make(chan struct{})}
	go func() {
		p.err = cmd.Wait()
		close(p.done)
	}()
	t.Cleanup(func() {
		_ = cmd.Process.Signal(syscall.SIGTERM)
		select {
		case <-p.done:
		case <-time.After(15 * time.Second):
			_ = cmd.Process.Kill()
			<-p.done
		}
		if t.Failed() {
			t.Logf("process output:\n%s", p.Output())
		}
	})
	return p
}

// WaitOutput waits until the process's output matches re and returns the
// leftmost match and its submatches, failing the test if the process exits or
// the deadline passes first.
func (p *Process) WaitOutput(t *testing.T, re *regexp.Regexp) []string {
	t.Helper()
	deadline := time.After(30 * time.Second)
	for {
		if m := re.FindStringSubmatch(p.Output()); m != nil {
			return m
		}
		select {
		case <-p.done:
			if m := re.FindStringSubmatch(p.Output()); m != nil {
				return m
			}
			t.Fatalf("process exited before its output matched %s: %v", re, p.err)
		case <-deadline:
			t.Fatalf("output did not match %s within the deadline", re)
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// WaitReady polls url until it answers 200, failing the test if the process
// exits or the deadline passes first. Any server on url satisfies it, so url
// has to be an address the process reported binding, never one picked for it
// in advance: a port free when it was picked can be taken by a test server
// before the process binds it.
func (p *Process) WaitReady(t *testing.T, url string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			t.Fatalf("readiness request: %v", err)
		}
		if resp, err := http.DefaultClient.Do(req); err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return
			}
		}
		select {
		case <-p.done:
			t.Fatalf("process exited before %s was ready: %v", url, p.err)
		case <-ctx.Done():
			t.Fatalf("%s was not ready within the deadline", url)
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// Stop sends the process SIGTERM, as an orchestrator stopping it would, and
// returns its exit code once it has exited, failing the test if it outlives
// the deadline.
func (p *Process) Stop(t *testing.T) int {
	t.Helper()
	if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("signal the process: %v", err)
	}
	select {
	case <-p.done:
	case <-time.After(15 * time.Second):
		t.Fatal("the process did not exit within the deadline")
	}
	var exitErr *exec.ExitError
	switch {
	case p.err == nil:
		return 0
	case errors.As(p.err, &exitErr):
		return exitErr.ExitCode()
	default:
		t.Fatalf("wait for the process: %v", p.err)
		return 0
	}
}

// RunMain runs the current test binary's command to completion with env as its
// whole environment, and returns its exit code and output.
func RunMain(t *testing.T, env []string, args ...string) (int, string) {
	t.Helper()
	cmd, output := mainCommand(t, env, args)
	err := cmd.Run()
	var exitErr *exec.ExitError
	switch {
	case err == nil:
		return 0, output.String()
	case errors.As(err, &exitErr):
		return exitErr.ExitCode(), output.String()
	default:
		t.Fatalf("run %s: %v", os.Args[0], err)
		return 0, ""
	}
}

func mainCommand(t *testing.T, env, args []string) (*exec.Cmd, *SyncBuffer) {
	t.Helper()
	output := &SyncBuffer{}
	cmd := exec.CommandContext(t.Context(), os.Args[0], append([]string{mainChildArg}, args...)...)
	cmd.Env = env
	cmd.Stdout = output
	cmd.Stderr = output
	return cmd, output
}

// UnreachableAddr returns a loopback address that refuses every connection
// for the rest of the test. Its port is bound and never listened on, so the
// kernel gives it to no other socket until the test ends — not even to a
// server that binds port 0 in a test running beside this one. A port that was
// only free a moment ago carries no such promise.
func UnreachableAddr(t *testing.T) string {
	t.Helper()
	// ForkLock keeps a child started meanwhile from inheriting the socket
	// before it is marked close-on-exec.
	syscall.ForkLock.RLock()
	fd, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_STREAM, 0)
	if err == nil {
		syscall.CloseOnExec(fd)
	}
	syscall.ForkLock.RUnlock()
	if err != nil {
		t.Fatalf("open a socket: %v", err)
	}
	t.Cleanup(func() { _ = syscall.Close(fd) })
	if err := syscall.Bind(fd, &syscall.SockaddrInet4{Addr: [4]byte{127, 0, 0, 1}}); err != nil {
		t.Fatalf("bind a loopback port: %v", err)
	}
	sa, err := syscall.Getsockname(fd)
	if err != nil {
		t.Fatalf("read the bound port: %v", err)
	}
	return net.JoinHostPort("127.0.0.1", strconv.Itoa(sa.(*syscall.SockaddrInet4).Port))
}

// DeploymentSecrets returns the bootstrap secrets a standard deployment sets
// for every server process.
func DeploymentSecrets() map[string]string {
	return map[string]string{
		"PUBLIRA_AUTH_JWT_SECRET":                  "startup-test-jwt-secret-at-least-32-bytes",
		"PUBLIRA_SECRET_ENCRYPTION_KEYS":           "k1:" + base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 32)),
		"PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID": "k1",
		"PUBLIRA_REVALIDATE_TOKEN":                 "startup-test-revalidate-token-of-32-bytes",
		"PUBLIRA_WEB_SERVICE_TOKEN":                "startup-test-web-service-token-of-32-bytes",
		"PUBLIRA_PLATFORM_SERVICE_TOKEN":           "startup-test-platform-service-token-of-32-bytes",
	}
}

// Env merges groups of variables into the KEY=value list exec.Cmd.Env takes.
func Env(groups ...map[string]string) []string {
	var env []string
	for _, vars := range groups {
		for k, v := range vars {
			env = append(env, fmt.Sprintf("%s=%s", k, v))
		}
	}
	return env
}

// SyncBuffer collects output that one goroutine or process writes while the
// test reads it.
type SyncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *SyncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *SyncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}
