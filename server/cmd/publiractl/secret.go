package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"golang.org/x/term"

	"github.com/publira/publira/server/internal/fielderr"
)

// console is the terminal a command reads secrets from and reports on.
type console struct {
	stdin  io.Reader
	stderr io.Writer
	// isTerminal reports whether stdin is a terminal. maskEcho turns its echo
	// off, and the function it returns puts the terminal back as it was;
	// readPassword then reads one line from it and leaves the terminal alone.
	isTerminal   func() bool
	maskEcho     func() (restore func() error, err error)
	readPassword func() ([]byte, error)
}

func osConsole() console {
	fd := int(os.Stdin.Fd())
	return console{
		stdin:        os.Stdin,
		stderr:       os.Stderr,
		isTerminal:   func() bool { return term.IsTerminal(fd) },
		maskEcho:     func() (func() error, error) { return maskEcho(fd) },
		readPassword: func() ([]byte, error) { return readLine(os.Stdin) },
	}
}

// readMasked reads one line from the terminal without echoing it, and gives up
// with ctx's cause when ctx is done first. Echo is turned off before the read
// starts and back on once it ends or is given up, so a read left blocked
// behind an interrupt cannot leave it off.
func (c console) readMasked(ctx context.Context) ([]byte, error) {
	restore, err := c.maskEcho()
	if err != nil {
		return nil, err
	}
	raw, err := awaitInput(ctx, c.readPassword)
	if restoreErr := restore(); restoreErr != nil {
		return nil, errors.Join(err, fmt.Errorf("restore the terminal: %w", restoreErr))
	}
	return raw, err
}

// readLine reads up to a line break from r, one byte at a time so nothing
// after it is consumed, dropping the line break, any carriage return, and the
// byte a backspace erases.
func readLine(r io.Reader) ([]byte, error) {
	var b [1]byte
	var line []byte
	for {
		n, err := r.Read(b[:])
		if n > 0 {
			switch b[0] {
			case '\b':
				if len(line) > 0 {
					line = line[:len(line)-1]
				}
			case '\n':
				return line, nil
			case '\r':
			default:
				line = append(line, b[0])
			}
			continue
		}
		if err != nil {
			if errors.Is(err, io.EOF) && len(line) > 0 {
				return line, nil
			}
			return line, err
		}
	}
}

// awaitInput runs read, which blocks until stdin gives it something, and
// returns ctx's cause as soon as ctx is done. A blocked read cannot be
// interrupted, so it is left behind to end with the process; a signal caught
// to cancel ctx would otherwise leave the command waiting at its prompt.
func awaitInput[T any](ctx context.Context, read func() (T, error)) (T, error) {
	type result struct {
		value T
		err   error
	}
	if err := context.Cause(ctx); err != nil {
		var zero T
		return zero, err
	}
	done := make(chan result, 1)
	go func() {
		value, err := read()
		done <- result{value, err}
	}()
	select {
	case r := <-done:
		return r.value, r.err
	case <-ctx.Done():
		var zero T
		return zero, context.Cause(ctx)
	}
}

// secret is a value a command stores and never takes on its command line,
// where ps and the shell history would show it.
type secret struct {
	name      string
	label     string
	fromStdin bool
	// file is the path --<name>-file named, "" when it was not given.
	file string
	// env is the variable --<name>-env named, "" when it was not given.
	env string
	// keepable is a secret a command already has a saved value for, which
	// reads as "" when none is given.
	keepable bool
	// absent is what an optional secret left out means, and empty for a
	// secret that is asked for when it is left out.
	absent string
}

var (
	errNoSecretFile     = errors.New("names no file")
	errNoSecretVariable = errors.New("names no variable")
)

// Secret declares --<name>-file, --<name>-stdin, and --<name>-env, the only
// flags through which the secret can be given; without any of them the secret
// is asked for at a masked prompt. No flag named after the secret itself
// exists, so --<name>=value is a usage error.
func (f *commandFlags) Secret(name, label string) *secret {
	s := &secret{name: name, label: label}
	f.BoolVar(&s.fromStdin, name+"-stdin", false, "read the "+label+" from the whole of stdin")
	// An empty path is refused rather than read as the flag left out, which
	// would fall back to the prompt or to the saved secret.
	f.Func(name+"-file", "read the "+label+" from the whole of the named `file`", func(path string) error {
		if path == "" {
			return errNoSecretFile
		}
		s.file = path
		return nil
	})
	// Only the variable's name is on the command line, so ps shows the name
	// and the value stays in the environment of the process.
	f.Func(name+"-env", "read the "+label+" from the environment `variable` of that name", func(variable string) error {
		if variable == "" {
			return errNoSecretVariable
		}
		s.env = variable
		return nil
	})
	f.secrets = append(f.secrets, s)
	return s
}

// KeepableSecret is [commandFlags.Secret] for a secret that replaces a saved
// one: left blank at the prompt, or not given where no terminal can prompt for
// it, it reads as "" and the saved one is kept.
func (f *commandFlags) KeepableSecret(name, label string) *secret {
	s := f.Secret(name, label)
	s.keepable = true
	return s
}

// OptionalSecret is [commandFlags.Secret] for a secret whose absence is a
// choice of its own, which absent describes: it is never asked for at a
// prompt, and left out it reads as "".
func (f *commandFlags) OptionalSecret(name, label, absent string) *secret {
	s := f.Secret(name, label)
	s.absent = absent
	return s
}

// given reports whether the secret was given through one of its flags rather
// than left to the prompt.
func (s *secret) given() bool {
	return len(s.sources()) > 0
}

// sources are the flags the secret was given through.
func (s *secret) sources() []string {
	var flags []string
	if s.fromStdin {
		flags = append(flags, "--"+s.name+"-stdin")
	}
	if s.file != "" {
		flags = append(flags, "--"+s.name+"-file")
	}
	if s.env != "" {
		flags = append(flags, "--"+s.name+"-env")
	}
	return flags
}

// flags names every flag the secret can be given through, for a message that
// asks for one of them. The variable comes last, as the fallback for a
// platform that cannot hand a container a file.
func (s *secret) flags() string {
	return "--" + s.name + "-file, --" + s.name + "-stdin, or --" + s.name + "-env"
}

// source is the flag the secret was given through, and the stdin one when it
// was typed at the prompt, which has no flag of its own.
func (s *secret) source() string {
	if flags := s.sources(); len(flags) > 0 {
		return flags[0]
	}
	return "--" + s.name + "-stdin"
}

// refusal names s's flag when err refuses field, and leaves every other
// refusal to named.
func (s *secret) refusal(err error, field string, named func(error) error) error {
	if fielderr.Field(err) == field {
		return fmt.Errorf("%s: %w", s.source(), err)
	}
	return named(err)
}

// checkSecretSources refuses a secret given through more than one of its
// flags, more than one secret on stdin, which a single stream cannot tell
// apart. Any number of secrets can each come from a file or a variable.
func (f *commandFlags) checkSecretSources() error {
	var fromStdin []string
	for _, s := range f.secrets {
		if flags := s.sources(); len(flags) > 1 {
			return fmt.Errorf("%s cannot be given together", strings.Join(flags, " and "))
		}
		if s.fromStdin {
			fromStdin = append(fromStdin, "--"+s.name+"-stdin")
		}
	}
	if len(fromStdin) > 1 {
		return fmt.Errorf("only one secret can be read from stdin per invocation, got %s", strings.Join(fromStdin, " and "))
	}
	return nil
}

// checkSecretVariables refuses a variable that holds no secret. It runs before
// the command does rather than when the secret is read, so nothing has been
// written yet. Only the variable's name is reported, never what it holds.
func (f *commandFlags) checkSecretVariables() error {
	for _, s := range f.secrets {
		if s.env == "" {
			continue
		}
		switch value, ok := os.LookupEnv(s.env); {
		case !ok:
			return fmt.Errorf("--%s-env names %s, which is not set", s.name, s.env)
		case dropLineBreak([]byte(value)) == "":
			return fmt.Errorf("--%s-env names %s, which is empty", s.name, s.env)
		}
	}
	return nil
}

// read takes the secret from the file, variable, or stdin its flag named, else
// from a masked prompt on the terminal. One line break ending the file, the
// variable, or stdin is dropped, so `echo "$PASSWORD" | publiractl …` stores
// the password alone.
func (s *secret) read(ctx context.Context, con console) (string, error) {
	var value string
	switch {
	case s.file != "":
		raw, err := os.ReadFile(s.file)
		if err != nil {
			return "", fmt.Errorf("read the %s from --%s-file: %w", s.label, s.name, err)
		}
		value = dropLineBreak(raw)
	case s.env != "":
		value = dropLineBreak([]byte(os.Getenv(s.env)))
	case s.fromStdin:
		raw, err := awaitInput(ctx, func() ([]byte, error) { return io.ReadAll(con.stdin) })
		if err != nil {
			return "", fmt.Errorf("read the %s from stdin: %w", s.label, err)
		}
		value = dropLineBreak(raw)
	case s.absent != "":
		return "", nil
	case con.isTerminal():
		prompt := s.label
		if s.keepable {
			prompt += " (blank keeps the saved one)"
		}
		_, _ = fmt.Fprintf(con.stderr, "%s: ", prompt)
		raw, err := con.readMasked(ctx)
		_, _ = io.WriteString(con.stderr, "\n")
		if err != nil {
			return "", fmt.Errorf("read the %s: %w", s.label, err)
		}
		if s.keepable && len(raw) == 0 {
			return "", nil
		}
		value = string(raw)
	case s.keepable:
		return "", nil
	default:
		return "", fmt.Errorf("stdin is not a terminal to prompt for the %[1]s on; name a file with --%[2]s-file, pipe it in with --%[2]s-stdin, or, where secrets are set only as environment variables, name one with --%[2]s-env", s.label, s.name)
	}
	if value == "" {
		return "", errors.New("the " + s.label + " is empty")
	}
	return value, nil
}

// readConfirmed is [secret.read] for a password an account is created with:
// typed at the prompt, it is asked for a second time and refused when the two
// differ, because nobody could sign in with a typo nobody saw. A password
// given through a flag is taken as it is.
func (s *secret) readConfirmed(ctx context.Context, con console) (string, error) {
	value, err := s.read(ctx, con)
	if err != nil || s.given() {
		return value, err
	}
	again := &secret{name: s.name, label: s.label + " again"}
	repeated, err := again.read(ctx, con)
	if err != nil {
		return "", err
	}
	if repeated != value {
		return "", fmt.Errorf("the two %ss do not match", s.label)
	}
	return value, nil
}

// dropLineBreak is raw without the one line break a shell or an editor ends it
// with.
func dropLineBreak(raw []byte) string {
	return strings.TrimSuffix(strings.TrimSuffix(string(raw), "\n"), "\r")
}
