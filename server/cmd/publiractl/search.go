package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/catalogindex"
	"github.com/publira/publira/server/internal/catalogsearch/opensearchbackend"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/platformtenants"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

var searchGroup = commandGroup{
	name:    "search",
	summary: "Save, test, and rebuild the engine the catalog search runs on",
	commands: []command{
		{name: "set", summary: "Save the flags given over the catalog search engine, keeping every other setting", setup: setupSearchSet},
		{name: "show", summary: "Print the saved search engine and the one the search answers from, without the password", setup: setupSearchShow},
		{name: "test", summary: "Ask the saved search engine what it is and which plugins every node has, or say that the search runs on sql", setup: setupSearchTest},
		{
			name:    "reindex",
			summary: "Rebuild the catalog index into a new index and move the alias onto it, or rewrite one tenant's documents in place",
			setup:   setupSearchReindex,
		},
	},
}

// searchFlags names the flag each refused field is given through.
var searchFlags = map[string]string{
	platformsearch.FieldEngine:   "--engine",
	platformsearch.FieldURL:      "--url",
	platformsearch.FieldIndex:    "--index",
	platformsearch.FieldUsername: "--username",
	platformsearch.FieldAnalysis: "--analysis-file",
}

var errAnalysisFlags = errors.New("--analysis-file and --default-analysis cannot both be given")

var errLocaleAnalysisFlag = errors.New("give a language and a file as LOCALE=FILE")

// searchError names the flag behind what platformsearch refused. localeFlags
// name the flag each change to a language's analysis came through, in the
// order of SaveParams.LocaleAnalyses.
func searchError(err error, flags map[string]string, localeFlags ...string) error {
	field := fielderr.Field(err)
	if flag := flags[field]; flag != "" {
		return fmt.Errorf("%s: %w", flag, err)
	}
	var index int
	if _, scanErr := fmt.Sscanf(field, platformsearch.FieldLocaleAnalyses+"[%d]", &index); scanErr == nil && index >= 0 && index < len(localeFlags) {
		return fmt.Errorf("%s: %w", localeFlags[index], err)
	}
	return err
}

func engineNames() string {
	names := make([]string, len(platformsearch.Engines))
	for i, engine := range platformsearch.Engines {
		names[i] = string(engine)
	}
	return strings.Join(names, ", ")
}

func setupSearchSet(f *commandFlags) func(context.Context, *commandEnv) error {
	engine := f.String("engine", "", "the engine the catalog search runs on, one of "+engineNames()+"; naming another than the saved one keeps none of its URL, index, and username")
	searchURL := f.String("url", "", "the engine's http:// or https:// URL, on every engine but sql")
	index := f.String("index", "", "the alias of the index holding the catalog; \"\" goes back to \""+opensearchbackend.DefaultIndex+"\", which an engine starts on")
	username := f.String("username", "", `the HTTP basic auth user, over https:// only; "" reaches the engine without credentials and removes the saved password`)
	analysisFile := f.String("analysis-file", "", "a JSON file holding the settings.analysis of the catalog index, defining the analyzers written_form and alternate_form and the normalizer exact_match; left out, the saved one is kept")
	defaultAnalysis := f.Bool("default-analysis", false, "go back to the default analysis, which needs no plugin")
	var localeAnalyses []platformsearch.LocaleAnalysisUpdate
	var localeFlags []string
	f.Func("locale-analysis-file", "build the index of one language from its own analysis, read from a JSON file held to what --analysis-file is, as `LOCALE=FILE`, such as en=english.json; repeat it for each language. A language it does not name keeps what its index is built from", func(v string) error {
		code, path, ok := strings.Cut(v, "=")
		if !ok || strings.TrimSpace(code) == "" || path == "" {
			return errLocaleAnalysisFlag
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("read the analysis of %s: %w", code, err)
		}
		localeAnalyses = append(localeAnalyses, platformsearch.LocaleAnalysisUpdate{Locale: code, Mode: platformsearch.AnalysisReplace, Analysis: string(raw)})
		localeFlags = append(localeFlags, "--locale-analysis-file")
		return nil
	})
	f.Func("shared-analysis-for", "drop the analysis of its own the `LOCALE` has, so its index is built from the shared one again; repeat it for each language", func(v string) error {
		localeAnalyses = append(localeAnalyses, platformsearch.LocaleAnalysisUpdate{Locale: v, Mode: platformsearch.AnalysisDefault})
		localeFlags = append(localeFlags, "--shared-analysis-for")
		return nil
	})
	password := f.KeepableSecret("password", "search engine password")
	named := func(err error) error {
		return password.refusal(err, platformsearch.FieldPassword, func(err error) error { return searchError(err, searchFlags, localeFlags...) })
	}
	return func(ctx context.Context, env *commandEnv) error {
		if *analysisFile != "" && *defaultAnalysis {
			return errAnalysisFlags
		}
		given := f.given()
		// An engine this release does not know is refused before anything is
		// read.
		if given["engine"] && !platformsearch.Engine(strings.TrimSpace(*engine)).Known() {
			return named(platformsearch.UnknownEngineError(*engine))
		}
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		// Nothing saved reads as the zero row, at revision 0, which names no
		// engine for a save to keep.
		row, _, err := platformsearch.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		// Only a flag given changes anything: the others keep what is saved,
		// and a revision moved on since this read refuses the save.
		stored := platformsearch.FromConfig(row)
		settings := stored.Settings
		if given["engine"] {
			settings.Engine = platformsearch.Engine(strings.TrimSpace(*engine))
			if settings.Engine != stored.Engine {
				// Another engine's values are not this one's to keep.
				settings = platformsearch.Settings{Engine: settings.Engine}
			}
		}
		if given["url"] {
			settings.URL = *searchURL
		}
		if given["index"] {
			settings.Index = *index
		}
		if given["username"] {
			settings.Username = *username
		}
		params := platformsearch.SaveParams{Settings: settings, SecretMode: secretupdate.Clear, LocaleAnalyses: localeAnalyses, ExpectedRevision: &stored.Revision}
		switch {
		case *analysisFile != "":
			raw, err := os.ReadFile(*analysisFile)
			if err != nil {
				return fmt.Errorf("read --analysis-file: %w", err)
			}
			params.AnalysisMode, params.Analysis = platformsearch.AnalysisReplace, string(raw)
		case *defaultAnalysis:
			params.AnalysisMode = platformsearch.AnalysisDefault
		}
		if err := params.Validate(); err != nil {
			return named(err)
		}
		// Without a username the engine is reached without credentials, so
		// there is no password to ask for or to encrypt.
		var secrets secretcrypto.SecretManager
		if strings.TrimSpace(settings.Username) != "" {
			manager, err := env.secretManager()
			if err != nil {
				return err
			}
			secrets = manager
			if params.Password, err = password.read(ctx, env.console); err != nil {
				return err
			}
			params.SecretMode = secretupdate.Unchanged
			if params.Password != "" {
				params.SecretMode = secretupdate.Replace
			}
		} else if password.given() {
			return named(&fielderr.Invalid{Field: platformsearch.FieldUsername, Err: platformsearch.ErrUsernameRequired})
		}

		refuseUnsealed(secrets, db)
		saved, err := platformsearch.Save(ctx, db, env.logger, secrets, auditlog.SystemPlatformActor, params)
		if err != nil {
			return named(err)
		}
		_, err = fmt.Fprintf(env.stdout, "Saved the search engine %s, revision %d. %s\n", saved.Engine, saved.Revision, searchStateSentence(platformsearch.FromConfig(saved)))
		return err
	}
}

// searchStateSentence says where the search answers from against what is
// saved.
func searchStateSentence(stored platformsearch.Stored) string {
	switch stored.State {
	case platformsearch.Building:
		return "The worker builds the index " + stored.Index + " on it from the database, and the search moves onto it once the index is built."
	case platformsearch.BuildFailed:
		return "Building its index failed, and the worker tries again on its next pass; the search answers from " + string(stored.Serving.Engine) + " until it succeeds."
	default:
		return "The search answers from it."
	}
}

func setupSearchShow(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		row, found, err := platformsearch.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		if !found {
			_, err = fmt.Fprintln(env.stdout, "No search engine is saved; the catalog search runs on sql")
			return err
		}
		stored := platformsearch.FromConfig(row)
		orElse := func(value, fallback string) string {
			if value == "" {
				return fallback
			}
			return value
		}
		password := "not saved"
		if stored.HasPassword {
			password = "saved"
		}
		var b strings.Builder
		fmt.Fprintf(&b, "Engine:\t%s\n", stored.Engine)
		if stored.Engine.HasIndex() {
			fmt.Fprintf(&b, "URL:\t%s\n", stored.URL)
			fmt.Fprintf(&b, "Index:\t%s\n", stored.Index)
			fmt.Fprintf(&b, "Username:\t%s\n", orElse(stored.Username, "none"))
			fmt.Fprintf(&b, "Password:\t%s\n", password)
		}
		if stored.Engine.HasIndex() {
			fmt.Fprintf(&b, "Analysis:\t%s\n", analysisName(stored.Analysis))
			fmt.Fprintf(&b, "Own analysis:\t%s\n", orElse(strings.Join(stored.OwnAnalysisLocales(), ", "), "none"))
		}
		fmt.Fprintf(&b, "Revision:\t%d\n", stored.Revision)
		fmt.Fprintf(&b, "Updated:\t%s\n", formatTime(row.UpdatedAt))
		serving := string(stored.Serving.Engine)
		if stored.Serving.Engine.HasIndex() {
			serving += " at " + stored.Serving.URL + ", index " + stored.Serving.Index + ", " + analysisName(stored.Serving.Analysis) + " analysis"
		}
		fmt.Fprintf(&b, "Searching on:\t%s (revision %d)\n", serving, stored.Serving.Revision)
		switch stored.State {
		case platformsearch.Building:
			fmt.Fprintf(&b, "Build:\tdue; the worker builds the index of revision %d\n", stored.Revision)
		case platformsearch.BuildFailed:
			fmt.Fprintf(&b, "Build:\tfailed at %s: %s\n", formatTime(stored.Failure.FailedAt), stored.Failure.Error)
		default:
			fmt.Fprintf(&b, "Build:\tnone due\n")
		}
		return printTable(env.stdout, b.String())
	}
}

// analysisName says which analysis an index is built with.
func analysisName(analysis string) string {
	if analysis == "" {
		return "default"
	}
	return "saved"
}

// optionalSecrets is the secret manager when the keys are set, and nil when
// they are not, for a command that needs one only for a stored password.
func optionalSecrets(env *commandEnv) (platformsearch.Decrypter, error) {
	manager, err := env.secretManager()
	switch {
	case err == nil:
		return manager, nil
	case errors.Is(err, errNoEncryptionKeys):
		return nil, nil
	default:
		return nil, err
	}
}

func setupSearchTest(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		// An engine reached without credentials holds no password, and tests
		// without the keys that would decrypt one.
		secrets, err := optionalSecrets(env)
		if err != nil {
			return err
		}
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		refuseUnsealed(secrets, db)
		q := dbmodels.New(db)
		tester := platformsearch.Tester{Secrets: secrets, Recorder: auditlog.New(q, env.logger)}
		result, err := tester.TestSaved(ctx, q, auditlog.SystemPlatformActor)
		switch {
		case errors.Is(err, platformsearch.ErrSecretManagerUnavailable):
			return errNoEncryptionKeys
		case errors.Is(err, platformsearch.ErrNotSaved):
			return printSQLSearchTest(env.stdout, "sql, the default, as no search engine is saved")
		case errors.Is(err, platformsearch.ErrSQLHasNothingToTest):
			return printSQLSearchTest(env.stdout, "sql, as saved")
		case err != nil:
			return err
		}
		return printSearchTest(env.stdout, result)
	}
}

// printSQLSearchTest prints what a test covers on the SQL engine. It is no
// failure: the settings were read from the one service this engine needs.
func printSQLSearchTest(w io.Writer, engine string) error {
	var b strings.Builder
	fmt.Fprintf(&b, "Engine:\t%s\n", engine)
	b.WriteString("Checked:\tthe search settings, read from the database\n")
	b.WriteString("Not applicable:\tthe connection, product, version, and plugins of an external engine, as sql connects to nothing beside the database\n")
	return printTable(w, b.String())
}

// printSearchTest prints what a connection test found, and refuses a test that
// failed.
func printSearchTest(w io.Writer, result platformsearch.Result) error {
	orUnknown := func(value string) string {
		if value == "" {
			return "unknown"
		}
		return value
	}
	// An engine that did not answer as one has no product or plugins to print.
	if result.Version != "" {
		var b strings.Builder
		fmt.Fprintf(&b, "Product:\t%s\n", orUnknown(result.Product))
		fmt.Fprintf(&b, "Version:\t%s\n", result.Version)
		plugins := "none"
		switch {
		case !result.PluginsListed:
			plugins = "unknown: the engine would not list them to this user"
		case len(result.Plugins) > 0:
			plugins = strings.Join(result.Plugins, ", ")
		}
		fmt.Fprintf(&b, "Plugins:\t%s\n", plugins)
		if err := printTable(w, b.String()); err != nil {
			return err
		}
	}
	if !result.Succeeded() {
		return fmt.Errorf("the search engine failed the connection test (%s)", result.Reason)
	}
	return nil
}

var errNoSearchIndex = errors.New("the catalog search runs on sql, which keeps no index to rebuild; save another engine with publiractl search set first")

func setupSearchReindex(f *commandFlags) func(context.Context, *commandEnv) error {
	ref := f.String("tenant", "", "rewrite only this tenant's documents, by public ID or domain, in the index the search answers from, without a new index")
	return func(ctx context.Context, env *commandEnv) error {
		secrets, err := optionalSecrets(env)
		if err != nil {
			return err
		}
		// The reindex reads every tenant's catalog and moves the search onto
		// what it built, which is the maintenance role's reach.
		db, err := openDBURL(resolveDBURL(defaultContentStatsDBURL, "PUBLIRA_CONTENT_STATS_DB_URL"))
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		refuseUnsealed(secrets, db)

		if *ref != "" {
			return syncSearchTenant(ctx, env, db, secrets, *ref)
		}
		result, err := platformsearch.Build(ctx, platformsearch.BuildParams{DB: db, Secrets: secrets, Logger: env.logger, Force: true})
		switch {
		case errors.Is(err, platformsearch.ErrNoIndex):
			return errNoSearchIndex
		case errors.Is(err, platformsearch.ErrSecretManagerUnavailable):
			return errNoEncryptionKeys
		case err != nil:
			return err
		}
		suffix := " The search answers from it."
		if !result.Serving {
			suffix = " The settings were saved again while it ran, so the worker builds the index of the newer ones next."
		}
		_, err = fmt.Fprintf(env.stdout, "Rebuilt the catalog indices behind %s; their aliases now name %s.%s\n", result.Alias, strings.Join(result.Indices, ", "), suffix)
		return err
	}
}

// syncSearchTenant rewrites one tenant's documents in the index the search
// answers from. It makes no new index: one holding a single tenant would have
// to copy every other tenant's documents across, and the writes their events
// made during the copy would be lost with the old index.
func syncSearchTenant(ctx context.Context, env *commandEnv, db *sql.DB, secrets platformsearch.Decrypter, ref string) error {
	tenant, err := platformtenants.Find(ctx, dbmodels.New(db), ref)
	if err != nil {
		return tenantError(err)
	}
	backend, err := platformsearch.NewResolver(platformsearch.ResolverConfig{
		Queries:  dbmodels.New(db),
		Secrets:  secrets,
		Interval: -1,
		Logger:   env.logger,
	}).Serving(ctx)
	switch {
	case errors.Is(err, platformsearch.ErrSecretManagerUnavailable):
		return errNoEncryptionKeys
	case err != nil:
		return err
	case backend == nil:
		return errNoSearchIndex
	}
	written, deleted, err := catalogindex.SyncTenant(ctx, db, backend, tenant.ID)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(env.stdout, "Rewrote the catalog documents of tenant %s: %d written, %d deleted.\n", tenant.PublicID, written, deleted)
	return err
}
