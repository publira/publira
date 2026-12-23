package main

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"strings"

	"github.com/publira/publira/server/config"
	"github.com/publira/publira/server/internal/logging"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretreseal"
)

// commandGroup is a group of commands, dispatched by the word that names it. A
// group can hold groups of its own, dispatched by the next word.
type commandGroup struct {
	name     string
	summary  string
	commands []command
	groups   []commandGroup
	// synopsis follows the group's words on its usage line, and is
	// "<command> [flags]" when empty.
	synopsis string
	// heading titles the list of commands in the usage, and is "Commands" when
	// empty.
	heading string
	// note closes the usage with what every command in the group shares.
	note string
}

// command is one subcommand of a commandGroup. setup declares its flags and
// returns what runs once they have been parsed; a returned error is a failure
// the command reports, and exits 1.
type command struct {
	name    string
	summary string
	setup   func(f *commandFlags) func(ctx context.Context, env *commandEnv) error
}

// rootGroup is what the first argument is looked up in.
var rootGroup = commandGroup{
	synopsis: "<command>",
	commands: []command{setupCommand},
	groups:   groups,
}

var groups = []commandGroup{dbGroup, envGroup, jobGroup, operatorGroup, outboxGroup, platformGroup, policyGroup, retentionGroup, searchGroup, smtpGroup, storageGroup, tenantGroup, webPushGroup}

// commandFlags is the flag set of one command, with the secrets it declared.
type commandFlags struct {
	*flag.FlagSet
	secrets []*secret
}

// given names the flags given on the command line, so that a set command
// changes only what they name and keeps every other saved value.
func (f *commandFlags) given() map[string]bool {
	given := map[string]bool{}
	f.Visit(func(fl *flag.Flag) { given[fl.Name] = true })
	return given
}

var errNotABoolean = errors.New("must be true or false")

// deferredValue is a flag's value that accepts whatever it is given and hands
// its first refusal to refuse. The flag package reports a refused value and an
// undeclared flag through the same untyped error, and only the second is a
// usage error.
type deferredValue struct {
	flag.Value
	refuse func(error)
}

func (v *deferredValue) IsBoolFlag() bool {
	b, ok := v.Value.(interface{ IsBoolFlag() bool })
	return ok && b.IsBoolFlag()
}

func (v *deferredValue) Set(s string) error {
	err := v.Value.Set(s)
	if err == nil {
		return nil
	}
	// The flag package's own types say only "parse error".
	if v.IsBoolFlag() {
		err = errNotABoolean
	} else if getter, ok := v.Value.(flag.Getter); ok {
		if _, ok := getter.Get().(int); ok {
			err = errNotAWholeNumber
		}
	}
	v.refuse(err)
	return nil
}

// deferRefusals makes f.Parse read past a value a declared flag refuses, and
// returns what reports the first one, naming its flag as a refused save does.
func (f *commandFlags) deferRefusals() func() error {
	var refused error
	f.VisitAll(func(fl *flag.Flag) {
		fl.Value = &deferredValue{Value: fl.Value, refuse: func(err error) {
			if refused == nil {
				refused = fmt.Errorf("--%s: %w", fl.Name, err)
			}
		}}
	})
	return func() error { return refused }
}

// commandEnv is what every command runs with. Its logger writes to stderr; a
// command whose log is its output, as db's and job's are, logs to stdout
// instead.
type commandEnv struct {
	console console
	stdout  io.Writer
	logger  *slog.Logger
}

// defaultPlatformDBURL is publira_platform on localhost:5432 with its
// development password, the same fallback publira server uses for
// PUBLIRA_PLATFORM_DB_URL.
const defaultPlatformDBURL = "postgres://publira_platform:platformpass@localhost:5432/publira?sslmode=disable"

// platformDBURL is the connection every settings and provisioning command
// opens: they write the platform_* tables and the tenant rows, which is what
// publira_platform and its reach across every tenant exist for. Unlike the job
// group's chains it never passes through PUBLIRA_DB_URL, so a forgotten
// variable fails to authenticate instead of writing as the database's owner.
func platformDBURL() (string, error) {
	return resolveDBURL(defaultPlatformDBURL, "PUBLIRA_PLATFORM_DB_URL")
}

func (e *commandEnv) openPlatformDB() (*sql.DB, error) {
	return openDBURL(platformDBURL())
}

// errNoEncryptionKeys stops a command that has a secret to store on an install
// whose servers could not decrypt it.
var errNoEncryptionKeys = errors.New("neither PUBLIRA_SECRET_ENCRYPTION_KEYS nor PUBLIRA_SECRET_ENCRYPTION_KEYS_FILE is set; a stored secret is encrypted with the keys the servers decrypt it with")

// secretManager encrypts a secret for storage with the keys config.New()
// resolves, which are the ones the servers read. A command calls it before it
// writes anything, so a missing key stops it with nothing changed; a command
// that stores no secret never reads the keys.
func (e *commandEnv) secretManager() (*secretcrypto.Manager, error) {
	cfg, err := config.New()
	if err != nil {
		return nil, err
	}
	if len(cfg.Encryption.Keys) == 0 {
		return nil, errNoEncryptionKeys
	}
	return secretcrypto.NewManager(cfg.Encryption.Keys, cfg.Encryption.PrimaryKeyID)
}

// refuseUnsealed has secrets refuse a v1 envelope, and a value in no envelope,
// once db records that it stores none, as the serving processes do. secrets is
// what a command opens sealed values with, and nil when it was given no keys.
func refuseUnsealed(secrets any, db *sql.DB) {
	if m, ok := secrets.(*secretcrypto.Manager); ok {
		m.RefuseUnboundWhen(secretreseal.RefusesUnbound(db))
		m.RefusePlaintextWhen(secretreseal.RefusesPlaintext(db))
	}
}

// runGroup dispatches args through g. It exits 0 on success, 1 on a failure
// the command reports, a flag value it cannot read included, and 2 on a usage
// error, with the usage text on stderr.
func runGroup(ctx context.Context, g *commandGroup, args []string, con console, stdout io.Writer) int {
	stderr := con.stderr
	if len(args) == 0 {
		return usageError(stderr, "a "+g.words("command")+" is required", g.usage())
	}
	for _, sub := range g.groups {
		if sub.name == args[0] {
			sub.name = g.words(sub.name)
			return runGroup(ctx, &sub, args[1:], con, stdout)
		}
	}
	for i := range g.commands {
		if g.commands[i].name == args[0] {
			return runCommand(ctx, g, &g.commands[i], args[1:], con, stdout)
		}
	}
	return usageError(stderr, fmt.Sprintf("unknown %s %q", g.words("command"), args[0]), g.usage())
}

// words prefixes word with the words that invoke g.
func (g *commandGroup) words(word string) string {
	if g.name == "" {
		return word
	}
	return g.name + " " + word
}

// runCommand runs c, a command of g, with its flags in args. It exits as
// runGroup does, except that a command a signal interrupted exits with the
// status the shell gives a process that signal killed.
func runCommand(ctx context.Context, g *commandGroup, c *command, args []string, con console, stdout io.Writer) int {
	stderr := con.stderr
	name := g.words(c.name)
	f := &commandFlags{FlagSet: flag.NewFlagSet(name, flag.ContinueOnError)}
	f.SetOutput(io.Discard)
	run := c.setup(f)
	usage := commandUsage(name, c, f)
	refused := f.deferRefusals()
	err := f.Parse(args)
	if errors.Is(err, flag.ErrHelp) {
		_, _ = io.WriteString(stderr, usage)
		return 0
	}
	// A command that declares no flags takes no arguments, and is refused with
	// its group's usage, since its own is only its summary.
	if !f.declared() && len(args) > 0 {
		return usageError(stderr, name+" takes no arguments", g.usage())
	}
	if err != nil {
		return usageError(stderr, flagError(err), usage)
	}
	// A positional argument is refused without being repeated: it may be a
	// secret typed where a flag was meant.
	if f.NArg() > 0 {
		return usageError(stderr, name+" takes no positional arguments", usage)
	}
	if err := f.checkSecretSources(); err != nil {
		return usageError(stderr, err.Error(), usage)
	}
	if err := cmp.Or(refused(), f.checkSecretVariables()); err != nil {
		return commandError(stderr, err)
	}

	logger, err := logging.New(stderr, slog.LevelInfo)
	if err != nil {
		return commandError(stderr, err)
	}
	env := &commandEnv{
		console: con,
		stdout:  stdout,
		logger:  logger,
	}
	if err := run(ctx, env); err != nil {
		var interrupted *interruptedError
		if errors.As(context.Cause(ctx), &interrupted) {
			_, _ = fmt.Fprintf(stderr, "publiractl: %s stopped: %v\n", name, interrupted)
			return interrupted.exitStatus()
		}
		if errors.Is(err, errLogged) {
			return 1
		}
		var missing *missingValueError
		if errors.As(err, &missing) {
			_, _ = io.WriteString(stderr, "publiractl: "+err.Error()+"\n")
			return 2
		}
		return commandError(stderr, err)
	}
	return 0
}

// missingValueError is a value a command needs and has no way to get: no flag
// gave it, nothing is saved, and there is no terminal to ask on. It exits 2,
// as a usage error does.
type missingValueError struct {
	flags string
}

func (e *missingValueError) Error() string {
	return e.flags + " is required; give it as a flag, or run on a terminal without --non-interactive to be asked for it"
}

// errLogged is a failure the command has already logged, so it exits 1
// without repeating it.
var errLogged = errors.New("the failure is logged")

// commandError reports a failure the command ran into and returns its exit
// status.
func commandError(w io.Writer, err error) int {
	_, _ = io.WriteString(w, "publiractl: "+err.Error()+"\n")
	return 1
}

func (g *commandGroup) usage() string {
	synopsis := cmp.Or(g.synopsis, "<command> [flags]")
	heading := cmp.Or(g.heading, "Commands")
	var b strings.Builder
	fmt.Fprintf(&b, "\nUsage: publiractl %s\n\n%s:\n", g.words(synopsis), heading)
	for _, c := range g.commands {
		fmt.Fprintf(&b, "  %-25s %s\n", c.name, c.summary)
	}
	for _, sub := range g.groups {
		fmt.Fprintf(&b, "  %-25s %s\n", sub.name, sub.summary)
	}
	if g.note != "" {
		b.WriteString("\n" + g.note + "\n")
	}
	return b.String()
}

// declared reports whether the command declared any flag.
func (f *commandFlags) declared() bool {
	declared := false
	f.VisitAll(func(*flag.Flag) { declared = true })
	return declared
}

func commandUsage(name string, c *command, f *commandFlags) string {
	var b strings.Builder
	fmt.Fprintf(&b, "\nUsage: publiractl %s", name)
	if f.declared() {
		b.WriteString(" [flags]")
	}
	fmt.Fprintf(&b, "\n\n%s\n", c.summary)
	var flags strings.Builder
	f.VisitAll(func(fl *flag.Flag) {
		typeName, usage := flag.UnquoteUsage(fl)
		fmt.Fprintf(&flags, "  --%s", fl.Name)
		if typeName != "" {
			fmt.Fprintf(&flags, " %s", typeName)
		}
		fmt.Fprintf(&flags, "\n    \t%s", usage)
		if fl.DefValue != "" && fl.DefValue != "false" {
			fmt.Fprintf(&flags, " (default %q)", fl.DefValue)
		}
		flags.WriteString("\n")
	})
	if flags.Len() > 0 {
		b.WriteString("\nFlags:\n" + flags.String())
	}
	if len(f.secrets) > 0 {
		b.WriteString("\nA secret is read from a file with its --*-file flag, from stdin with its\n--*-stdin flag, one per invocation, or from a masked prompt. Where a\nplatform sets secrets only as environment variables, its --*-env flag reads\nthe variable it names. It is never taken as an argument.\n")
	}
	for _, s := range f.secrets {
		switch {
		case s.keepable:
			fmt.Fprintf(&b, "The saved %[1]s is kept when it is left blank at the prompt,\nor when stdin is not a terminal and none of --%[2]s-file,\n--%[2]s-stdin, and --%[2]s-env is given.\n", s.label, s.name)
		case s.absent != "":
			fmt.Fprintf(&b, "The %s is never asked for at the prompt. Left out,\n%s.\n", s.label, s.absent)
		}
	}
	return b.String()
}

// flagSpellings are the places the flag package names a flag in its errors,
// always with one dash.
var flagSpellings = []string{"flag provided but not defined: -", "flag needs an argument: -"}

// flagError is what f.Parse refused, naming the flag with the two dashes the
// usage and every other message spell it with.
func flagError(err error) string {
	msg := err.Error()
	for _, spelling := range flagSpellings {
		msg = strings.Replace(msg, spelling, spelling+"-", 1)
	}
	return msg
}
