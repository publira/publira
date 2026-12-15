//go:build unix

package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"syscall"
	"testing"

	"github.com/publira/publira/server/config"
)

// SIGTERM, as an orchestrator stopping the container sends it, cancels the
// job's context and lets it return through its deferred cleanup instead of
// killing it mid-run.
func TestJobStopsOnSIGTERM(t *testing.T) {
	ctx, stop := interruptContext(t.Context())
	defer stop()
	running := make(chan struct{})
	var cause error
	cleanedUp := false
	group := &commandGroup{name: "job", commands: []command{
		jobCommand("wait", "Wait for a signal", func(ctx context.Context, _ *slog.Logger, _ *config.Config) error {
			defer func() { cleanedUp = true }()
			close(running)
			<-ctx.Done()
			cause = context.Cause(ctx)
			return cause
		}),
	}}
	go func() {
		<-running
		_ = syscall.Kill(os.Getpid(), syscall.SIGTERM)
	}()

	var stdout, stderr bytes.Buffer
	code := runGroup(ctx, group, []string{"wait"}, pipedConsole("", &stderr), &stdout)
	if code != 143 {
		t.Fatalf("exit code = %d, want 143\nstdout: %s\nstderr: %s", code, stdout.String(), stderr.String())
	}
	var interrupted *interruptedError
	if !errors.As(cause, &interrupted) || interrupted.signal != syscall.SIGTERM {
		t.Fatalf("the job's context was cancelled by %v, want SIGTERM", cause)
	}
	if !cleanedUp {
		t.Fatal("the job did not return through its deferred cleanup")
	}
	if want := "publiractl: job wait stopped: SIGTERM received\n"; stderr.String() != want {
		t.Fatalf("stderr = %q, want %q", stderr.String(), want)
	}
}

// Ctrl-C at a line prompt of setup stops it, although the line is never
// typed: the signal is caught rather than left to kill the process, so a
// prompt that waited on for its line would ignore it.
func TestSetupStopsAtALinePromptOnSIGINT(t *testing.T) {
	ctx, stop := interruptContext(t.Context())
	defer stop()
	stdin, typed := io.Pipe()
	t.Cleanup(func() { _ = typed.Close() })
	prompted := make(chan struct{})
	r := &setupRun{
		env: &commandEnv{console: console{stdin: stdin, stderr: promptWriter(prompted)}},
		in:  bufio.NewReader(stdin),
	}
	go func() {
		// The prompt is written before the read starts, so a signal sent
		// once it appears reaches a prompt that is waiting.
		<-prompted
		_ = syscall.Kill(os.Getpid(), syscall.SIGINT)
	}()

	_, err := r.ask(ctx, "Tenant name", "")
	var interrupted *interruptedError
	if !errors.As(err, &interrupted) || interrupted.signal != syscall.SIGINT {
		t.Fatalf("ask = %v, want SIGINT", err)
	}
	if code := interrupted.exitStatus(); code != 130 {
		t.Fatalf("exit status = %d, want 130", code)
	}
}

// promptWriter closes prompted when the first prompt is written to it.
type promptWriter chan struct{}

func (w promptWriter) Write(p []byte) (int, error) {
	select {
	case <-w:
	default:
		close(w)
	}
	return len(p), nil
}
