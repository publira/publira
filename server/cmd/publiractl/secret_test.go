package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
)

func TestSecretFromStdinDropsOneTrailingLineBreak(t *testing.T) {
	for _, tc := range []struct {
		stdin string
		want  string
	}{
		{stdin: "s3cret", want: "s3cret"},
		{stdin: "s3cret\n", want: "s3cret"},
		{stdin: "s3cret\r\n", want: "s3cret"},
		{stdin: " s3cret \n\n", want: " s3cret \n"},
		{stdin: "line one\nline two\n", want: "line one\nline two"},
	} {
		var stderr bytes.Buffer
		s := &secret{name: "password", label: "password", fromStdin: true}
		got, err := s.read(t.Context(), pipedConsole(tc.stdin, &stderr))
		if err != nil {
			t.Fatalf("read(%q): %v", tc.stdin, err)
		}
		if got != tc.want {
			t.Fatalf("read(%q) = %q, want %q", tc.stdin, got, tc.want)
		}
	}
}

func TestSecretPromptsOnATerminalWithoutEchoingIt(t *testing.T) {
	var stderr bytes.Buffer
	con := console{
		stdin:        strings.NewReader(""),
		stderr:       &stderr,
		isTerminal:   func() bool { return true },
		maskEcho:     untouchedTerminal,
		readPassword: func() ([]byte, error) { return []byte(testSecretValue), nil },
	}
	s := &secret{name: "smtp-password", label: "SMTP password"}

	got, err := s.read(t.Context(), con)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if got != testSecretValue {
		t.Fatalf("read = %q, want %q", got, testSecretValue)
	}
	if want := "SMTP password: \n"; stderr.String() != want {
		t.Fatalf("stderr = %q, want %q", stderr.String(), want)
	}
}

// A piped stdin with no -stdin flag cannot be prompted on, and reading it
// anyway would take input meant for something else.
func TestSecretWithoutATerminalOrItsFlagNamesTheFlag(t *testing.T) {
	var stderr bytes.Buffer
	s := &secret{name: "smtp-password", label: "SMTP password"}

	_, err := s.read(t.Context(), pipedConsole(testSecretValue, &stderr))
	if err == nil || !strings.Contains(err.Error(), "--smtp-password-stdin") {
		t.Fatalf("error = %v, want the flag named", err)
	}
}

func TestSecretFlagsNameTheVariableLast(t *testing.T) {
	s := &secret{name: "smtp-password", label: "SMTP password"}
	if got, want := s.flags(), "--smtp-password-file, --smtp-password-stdin, or --smtp-password-env"; got != want {
		t.Fatalf("flags() = %q, want %q", got, want)
	}
}

func TestSecretRefusesAnEmptyValue(t *testing.T) {
	for _, tc := range []struct {
		name string
		con  console
		s    *secret
	}{
		{
			name: "stdin",
			con:  pipedConsole("\n", &bytes.Buffer{}),
			s:    &secret{name: "password", label: "password", fromStdin: true},
		},
		{
			name: "prompt",
			con: console{
				stderr:       &bytes.Buffer{},
				isTerminal:   func() bool { return true },
				maskEcho:     untouchedTerminal,
				readPassword: func() ([]byte, error) { return nil, nil },
			},
			s: &secret{name: "password", label: "password"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := tc.s.read(t.Context(), tc.con); err == nil || !strings.Contains(err.Error(), "empty") {
				t.Fatalf("error = %v, want the empty value refused", err)
			}
		})
	}
}

func TestSecretPromptFailureIsReported(t *testing.T) {
	con := console{
		stderr:       &bytes.Buffer{},
		isTerminal:   func() bool { return true },
		maskEcho:     untouchedTerminal,
		readPassword: func() ([]byte, error) { return nil, errors.New("interrupted") },
	}
	s := &secret{name: "password", label: "password"}
	if _, err := s.read(t.Context(), con); err == nil || !strings.Contains(err.Error(), "interrupted") {
		t.Fatalf("error = %v, want the prompt failure", err)
	}
}

// Stdin is one stream, so two secrets on it could not be told apart.
func TestOnlyOneSecretReadsStdinPerInvocation(t *testing.T) {
	f := &commandFlags{FlagSet: flag.NewFlagSet("webpush save", flag.ContinueOnError)}
	f.Secret("vapid-private-key", "VAPID private key")
	f.Secret("smtp-password", "SMTP password")

	if err := f.Parse([]string{"--vapid-private-key-stdin"}); err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if err := f.checkSecretSources(); err != nil {
		t.Fatalf("one secret on stdin: %v", err)
	}
	if err := f.Parse([]string{"--vapid-private-key-stdin", "--smtp-password-stdin"}); err != nil {
		t.Fatalf("Parse: %v", err)
	}
	err := f.checkSecretSources()
	if err == nil || !strings.Contains(err.Error(), "only one secret") {
		t.Fatalf("error = %v, want two secrets on stdin refused", err)
	}
}

// A secret that replaces a saved one reads as "" when none is given, so the
// command keeps what is saved; one given on stdin must still hold something.
func TestKeepableSecretReadsBlankAsKeep(t *testing.T) {
	var stderr bytes.Buffer
	blankPrompt := console{
		stderr:       &stderr,
		isTerminal:   func() bool { return true },
		maskEcho:     untouchedTerminal,
		readPassword: func() ([]byte, error) { return nil, nil },
	}
	s := &secret{name: "password", label: "SMTP password", keepable: true}

	if got, err := s.read(t.Context(), blankPrompt); err != nil || got != "" {
		t.Fatalf("blank at the prompt = %q, %v; want \"\"", got, err)
	}
	if want := "SMTP password (blank keeps the saved one): \n"; stderr.String() != want {
		t.Fatalf("prompt = %q, want %q", stderr.String(), want)
	}
	if got, err := s.read(t.Context(), pipedConsole(testSecretValue, &bytes.Buffer{})); err != nil || got != "" {
		t.Fatalf("no terminal and no flag = %q, %v; want \"\" without reading stdin", got, err)
	}

	s.fromStdin = true
	if _, err := s.read(t.Context(), pipedConsole("\n", &bytes.Buffer{})); err == nil || !strings.Contains(err.Error(), "empty") {
		t.Fatalf("an empty stdin = %v, want it refused", err)
	}
}

func writeSecretFile(t *testing.T, contents string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "secret")
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	return path
}

// A file is read as stdin is, so a secret mounted by an orchestrator stores
// what it holds without the line break an editor ends it with.
func TestSecretFromAFileDropsOneTrailingLineBreak(t *testing.T) {
	s := &secret{name: "password", label: "password", file: writeSecretFile(t, testSecretValue+"\n")}
	got, err := s.read(t.Context(), pipedConsole("from stdin", &bytes.Buffer{}))
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if got != testSecretValue {
		t.Fatalf("read = %q, want %q", got, testSecretValue)
	}
}

func TestSecretFromAFileRefusesAMissingOrEmptyOne(t *testing.T) {
	for _, tc := range []struct {
		name string
		s    *secret
		want string
	}{
		{name: "missing", s: &secret{name: "password", label: "password", file: filepath.Join(t.TempDir(), "absent")}, want: "--password-file"},
		{name: "empty", s: &secret{name: "password", label: "password", file: writeSecretFile(t, "\n")}, want: "empty"},
		{name: "empty and keepable", s: &secret{name: "password", label: "password", keepable: true, file: writeSecretFile(t, "")}, want: "empty"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := tc.s.read(t.Context(), pipedConsole("", &bytes.Buffer{})); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want one mentioning %q", err, tc.want)
			}
		})
	}
}

// Stdin carries one secret at most, but any number can each come from a file;
// one secret given through both of its flags is ambiguous.
func TestSecretSourcesAllowSeveralFilesButNotBothFlagsOfOneSecret(t *testing.T) {
	f := &commandFlags{FlagSet: flag.NewFlagSet("setup", flag.ContinueOnError)}
	f.Secret("secret-access-key", "secret access key")
	f.Secret("smtp-password", "SMTP password")

	if err := f.Parse([]string{"--secret-access-key-file", "a", "--smtp-password-file", "b"}); err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if err := f.checkSecretSources(); err != nil {
		t.Fatalf("two secrets from files: %v", err)
	}

	f = &commandFlags{FlagSet: flag.NewFlagSet("setup", flag.ContinueOnError)}
	f.Secret("smtp-password", "SMTP password")
	if err := f.Parse([]string{"--smtp-password-file", "a", "--smtp-password-stdin"}); err != nil {
		t.Fatalf("Parse: %v", err)
	}
	err := f.checkSecretSources()
	if err == nil || err.Error() != "--smtp-password-stdin and --smtp-password-file cannot be given together" {
		t.Fatalf("error = %v, want both flags of one secret refused", err)
	}
}

// An empty path is not the flag left out: an unset variable in
// --password-file "$PASSWORD_FILE" must not fall back to a prompt or a saved
// secret.
func TestSecretFileFlagRefusesAnEmptyPath(t *testing.T) {
	var stdout, stderr bytes.Buffer
	tg := &testGroup{}
	code := runGroup(t.Context(), tg.group(), []string{"save", "--host", "example.com", "--password-file="}, pipedConsole("", &stderr), &stdout)
	if code != 1 || stderr.String() != "publiractl: --password-file: names no file\n" {
		t.Fatalf("exit code = %d, stderr = %q; want 1 naming --password-file", code, stderr.String())
	}
	if tg.wrote {
		t.Fatal("the command ran")
	}
}

// A variable is read as a file is, so a value set with the line break it was
// stored with stores the secret alone.
func TestSecretFromAVariableDropsOneTrailingLineBreak(t *testing.T) {
	t.Setenv("PUBLIRA_TEST_SECRET", testSecretValue+"\n")
	s := &secret{name: "password", label: "password", env: "PUBLIRA_TEST_SECRET"}
	got, err := s.read(t.Context(), pipedConsole("from stdin", &bytes.Buffer{}))
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if got != testSecretValue {
		t.Fatalf("read = %q, want %q", got, testSecretValue)
	}
}

// Any number of secrets can each come from a variable, which is how a
// platform that sets secrets only in the environment hands over several.
func TestSecretSourcesAllowSeveralVariables(t *testing.T) {
	t.Setenv("ACCESS_KEY", "a")
	t.Setenv("SMTP_PASSWORD", "b")
	f := &commandFlags{FlagSet: flag.NewFlagSet("setup", flag.ContinueOnError)}
	f.Secret("secret-access-key", "secret access key")
	f.Secret("smtp-password", "SMTP password")

	if err := f.Parse([]string{"--secret-access-key-env", "ACCESS_KEY", "--smtp-password-env", "SMTP_PASSWORD"}); err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if err := f.checkSecretSources(); err != nil {
		t.Fatalf("two secrets from variables: %v", err)
	}
	if err := f.checkSecretVariables(); err != nil {
		t.Fatalf("two variables holding secrets: %v", err)
	}
}

// A variable that holds nothing is refused before the command runs, as an
// empty file is when it is read, and a keepable secret does not read it as
// "keep the saved one".
func TestSecretVariableRefusesAnUnsetOrEmptyOne(t *testing.T) {
	t.Setenv("EMPTY_SECRET", "\n")
	for _, tc := range []struct {
		variable string
		want     string
	}{
		{variable: "UNSET_SECRET", want: "--password-env names UNSET_SECRET, which is not set"},
		{variable: "EMPTY_SECRET", want: "--password-env names EMPTY_SECRET, which is empty"},
	} {
		t.Run(tc.variable, func(t *testing.T) {
			f := &commandFlags{FlagSet: flag.NewFlagSet("smtp set", flag.ContinueOnError)}
			f.KeepableSecret("password", "SMTP password")
			if err := f.Parse([]string{"--password-env", tc.variable}); err != nil {
				t.Fatalf("Parse: %v", err)
			}
			if err := f.checkSecretVariables(); err == nil || err.Error() != tc.want {
				t.Fatalf("error = %v, want %q", err, tc.want)
			}
		})
	}
}

// An empty name is not the flag left out, for the same reason an empty path
// is not.
func TestSecretEnvFlagRefusesAnEmptyName(t *testing.T) {
	var stdout, stderr bytes.Buffer
	tg := &testGroup{}
	code := runGroup(t.Context(), tg.group(), []string{"save", "--host", "example.com", "--password-env="}, pipedConsole("", &stderr), &stdout)
	if code != 1 || stderr.String() != "publiractl: --password-env: names no variable\n" {
		t.Fatalf("exit code = %d, stderr = %q; want 1 naming --password-env", code, stderr.String())
	}
	if tg.wrote {
		t.Fatal("the command ran")
	}
}

// untouchedTerminal is a terminal whose state nothing needs to put back.
func untouchedTerminal() (func() error, error) {
	return func() error { return nil }, nil
}

func TestSecretPromptRestoresTheTerminalWhenInterrupted(t *testing.T) {
	var stderr bytes.Buffer
	restored := 0
	reading := make(chan struct{})
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	con := console{
		stdin:      strings.NewReader(""),
		stderr:     &stderr,
		isTerminal: func() bool { return true },
		maskEcho: func() (func() error, error) {
			return func() error { restored++; return nil }, nil
		},
		// The read waits for a line that never comes, as one does when
		// Ctrl-C is pressed at the prompt.
		readPassword: func() ([]byte, error) {
			close(reading)
			<-release
			return nil, errors.New("read after the prompt was given up")
		},
	}
	ctx, cancel := context.WithCancelCause(t.Context())
	go func() {
		<-reading
		cancel(&interruptedError{signal: syscall.SIGINT})
	}()
	s := &secret{name: "smtp-password", label: "SMTP password"}

	_, err := s.read(ctx, con)
	var interrupted *interruptedError
	if !errors.As(err, &interrupted) {
		t.Fatalf("read = %v, want the interrupt", err)
	}
	if restored != 1 {
		t.Fatalf("the terminal was restored %d times, want once", restored)
	}
	if want := "SMTP password: \n"; stderr.String() != want {
		t.Fatalf("stderr = %q, want %q, so the shell's prompt starts on a line of its own", stderr.String(), want)
	}
}

func TestSecretPromptRestoresTheTerminalAfterARead(t *testing.T) {
	var events []string
	con := console{
		stdin:      strings.NewReader(""),
		stderr:     &bytes.Buffer{},
		isTerminal: func() bool { return true },
		maskEcho: func() (func() error, error) {
			events = append(events, "echo off")
			return func() error { events = append(events, "restored"); return nil }, nil
		},
		readPassword: func() ([]byte, error) {
			events = append(events, "read")
			return []byte(testSecretValue), nil
		},
	}
	s := &secret{name: "smtp-password", label: "SMTP password"}

	if _, err := s.read(t.Context(), con); err != nil {
		t.Fatalf("read: %v", err)
	}
	if want := []string{"echo off", "read", "restored"}; !slices.Equal(events, want) {
		t.Fatalf("events = %q, want %q", events, want)
	}
}

func TestReadLineStopsAtTheLineBreak(t *testing.T) {
	for _, tc := range []struct {
		in   string
		want string
	}{
		{in: "s3cret\nnext", want: "s3cret"},
		{in: "s3cret\r\n", want: "s3cret"},
		{in: "s3cx\bret\n", want: "s3cret"},
		{in: "s3cret", want: "s3cret"},
	} {
		r := strings.NewReader(tc.in)
		got, err := readLine(r)
		if err != nil || string(got) != tc.want {
			t.Fatalf("readLine(%q) = %q, %v, want %q", tc.in, got, err, tc.want)
		}
	}
	if _, err := readLine(strings.NewReader("")); !errors.Is(err, io.EOF) {
		t.Fatalf("readLine of nothing = %v, want EOF", err)
	}
}

func TestSecretFromStdinStopsWhenInterrupted(t *testing.T) {
	stdin, _ := io.Pipe()
	t.Cleanup(func() { _ = stdin.Close() })
	con := pipedConsole("", &bytes.Buffer{})
	con.stdin = stdin
	ctx, cancel := context.WithCancelCause(t.Context())
	cancel(&interruptedError{signal: syscall.SIGTERM})
	s := &secret{name: "password", label: "password", fromStdin: true}

	_, err := s.read(ctx, con)
	var interrupted *interruptedError
	if !errors.As(err, &interrupted) {
		t.Fatalf("read = %v, want the interrupt", err)
	}
}
