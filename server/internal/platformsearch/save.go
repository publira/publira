package platformsearch

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/catalogsearch/opensearchbackend"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("platform search settings have changed since they were read")

	// ErrAnalysisUnchecked refuses a save whose analysis the engine could not
	// be asked about: one that does not answer, or refuses the credentials.
	ErrAnalysisUnchecked = errors.New("the search engine could not be asked whether it builds an index from the analysis")

	errNegativeRevision = errors.New("expected_revision must not be negative")
)

const (
	auditTargetType = "search_config"
	auditTargetID   = "platform"
)

// Querier reads the saved configuration.
type Querier interface {
	GetPlatformSearchConfig(ctx context.Context) (dbmodels.PlatformSearchConfig, error)
}

// PasswordBinding is what the search password is sealed for. The serving
// password is a copy of a saved one, so it is sealed for the same.
var PasswordBinding = secretcrypto.ForPlatform(secretcrypto.PurposePlatformSearchPassword)

// SecretManager encrypts the password a save stores and decrypts the one a
// process connects with.
type SecretManager interface {
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

// Get reads the saved row, reporting false when there is none.
func Get(ctx context.Context, q Querier) (dbmodels.PlatformSearchConfig, bool, error) {
	row, err := q.GetPlatformSearchConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformSearchConfig{}, false, nil
	}
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, false, fmt.Errorf("get platform search config: %w", err)
	}
	return row, true, nil
}

// SaveParams replaces the saved settings. The password is SecretMode applied
// to Password, the analysis AnalysisMode applied to Analysis, and the analyses
// of single languages each of LocaleAnalyses applied to the saved ones.
type SaveParams struct {
	Settings     Settings
	SecretMode   secretupdate.Mode
	Password     string
	AnalysisMode AnalysisMode
	// Analysis is the settings.analysis AnalysisReplace saves, as JSON.
	Analysis string
	// LocaleAnalyses change the analyses of single languages, at most one per
	// language. A language none of them names keeps what it has.
	LocaleAnalyses []LocaleAnalysisUpdate
	// ExpectedRevision is the revision Settings were read at, 0 when none were
	// saved. Nil saves over whatever is stored, for a caller that read nothing.
	ExpectedRevision *int64
}

// LocaleAnalysisUpdate is a change to the analysis of one language's index.
// Mode is an [AnalysisMode] read for that language: AnalysisReplace saves
// Analysis as its own, and AnalysisDefault drops its own, so its index is
// built from the shared analysis again.
type LocaleAnalysisUpdate struct {
	Locale   string
	Mode     AnalysisMode
	Analysis string
}

// Validate refuses p without reading anything.
func (p SaveParams) Validate() error {
	settings := Normalize(p.Settings)
	if err := Validate(settings); err != nil {
		return err
	}
	if _, err := p.analysis(settings, ""); err != nil {
		return err
	}
	if _, err := p.localeAnalyses(settings, nil); err != nil {
		return err
	}
	if p.ExpectedRevision != nil && *p.ExpectedRevision < 0 {
		return &fielderr.Invalid{Field: FieldExpectedRevision, Err: errNegativeRevision}
	}
	return nil
}

// Save writes p in one transaction on db, with its entry filed under actor.
//
// A save that needs no index built moves the search onto it in the same
// write: the SQL engine, or the target the search already answers from with
// other credentials. Any other target is left for the worker to build, and the
// search keeps answering from where it is until that build has completed.
//
// The engine is asked about the analyses before the transaction begins, since
// it can take minutes to answer and the worker writes the same row. The row is
// then locked and p applied to it again, so the password a save keeps is the
// one its revision was compared against rather than one another session has
// since replaced, and a row that moved on while the engine was asked is an
// [ErrConflict]: the answer was about the row before. A save that changes no
// stored value writes nothing and files nothing.
func Save(
	ctx context.Context,
	db *sql.DB,
	logger *slog.Logger,
	encryptor SecretManager,
	actor auditlog.PlatformActor,
	p SaveParams,
) (dbmodels.PlatformSearchConfig, error) {
	if err := p.Validate(); err != nil {
		return dbmodels.PlatformSearchConfig{}, err
	}
	settings := Normalize(p.Settings)
	read, _, err := Get(ctx, dbmodels.New(db))
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, err
	}
	planned, err := p.changeTo(read, settings, encryptor)
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, err
	}
	if planned.none {
		return read, nil
	}
	if err := checkAnalyses(ctx, settings, planned, encryptor); err != nil {
		return dbmodels.PlatformSearchConfig{}, err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	current, err := q.LockPlatformSearchConfig(ctx)
	found := !errors.Is(err, sql.ErrNoRows)
	if err != nil && found {
		return dbmodels.PlatformSearchConfig{}, fmt.Errorf("lock platform search config: %w", err)
	}
	next, err := p.changeTo(current, settings, encryptor)
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, err
	}
	if current.Revision != read.Revision && len(planned.checks)+len(next.checks) > 0 {
		return dbmodels.PlatformSearchConfig{}, ErrConflict
	}
	if next.none {
		return current, nil
	}
	saved, err := write(ctx, q, settings, current, found, next.params)
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, err
	}
	if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
		Action:     "platform_search_settings_updated",
		TargetType: auditTargetType,
		TargetID:   auditTargetID,
		Outcome:    auditlog.OutcomeSuccess,
	})); err != nil {
		return dbmodels.PlatformSearchConfig{}, fmt.Errorf("audit platform_search_settings_updated: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.PlatformSearchConfig{}, fmt.Errorf("commit: %w", err)
	}
	return saved, nil
}

// change is what a save does to the row it was worked out from.
type change struct {
	params dbmodels.UpdatePlatformSearchConfigParams
	checks []analysisCheck
	// none is a save of the values the row already holds.
	none bool
}

// changeTo works out what p does to current, the zero row when nothing is
// saved yet, refusing a revision current is not at. Any revision but zero was
// read from a row that has since been deleted when there is none, and creating
// one would resurrect values nobody confirmed.
func (p SaveParams) changeTo(current dbmodels.PlatformSearchConfig, settings Settings, encryptor SecretManager) (change, error) {
	if p.ExpectedRevision != nil && *p.ExpectedRevision != current.Revision {
		return change{}, ErrConflict
	}
	params, err := configParams(settings, p, current, encryptor)
	if err != nil {
		return change{}, err
	}
	if params == storedParams(current) {
		return change{none: true}, nil
	}
	return change{params: params, checks: p.analysisChecks(settings, params, current)}, nil
}

// write saves params over current, the row the transaction of q has locked, or
// creates the row when found is false.
func write(ctx context.Context, q *dbmodels.Queries, settings Settings, current dbmodels.PlatformSearchConfig, found bool, params dbmodels.UpdatePlatformSearchConfigParams) (dbmodels.PlatformSearchConfig, error) {
	if !found {
		// Nothing saved is the SQL engine, which is all a first save can
		// share a target with.
		params.Serve = !settings.Engine.HasIndex()
		inserted, err := q.InsertPlatformSearchConfig(ctx, dbmodels.InsertPlatformSearchConfigParams(params))
		// Two first saves both find nothing to lock; the primary key settles
		// which one wins.
		if dberr.IsUniqueViolation(err) {
			return dbmodels.PlatformSearchConfig{}, ErrConflict
		}
		if err != nil {
			return dbmodels.PlatformSearchConfig{}, fmt.Errorf("insert platform search config: %w", err)
		}
		return inserted, nil
	}
	// Another analysis of a language is another index of it, even on the
	// target the search answers from: the one it has was built with the
	// analysis it was.
	serving := FromConfig(current).Serving
	params.Serve = !settings.Engine.HasIndex() || settings.Target() == serving.Target() && sameAnalyses(params, serving)
	updated, err := q.UpdatePlatformSearchConfig(ctx, params)
	if err != nil {
		return dbmodels.PlatformSearchConfig{}, fmt.Errorf("update platform search config: %w", err)
	}
	return updated, nil
}

// analysis answers the definition the row ends up holding, given the one it
// holds now: what the request gives, the default, or what is saved. The SQL
// engine keeps none.
func (p SaveParams) analysis(settings Settings, current string) (string, error) {
	if !p.AnalysisMode.known() {
		return "", &fielderr.Invalid{Field: FieldAnalysisUpdateMode, Err: fmt.Errorf("%w: %d", errInvalidAnalysisMode, p.AnalysisMode)}
	}
	if !settings.Engine.HasIndex() {
		if p.AnalysisMode == AnalysisReplace {
			return "", &fielderr.Invalid{Field: FieldAnalysis, Err: errSQLTakesNoAnalysis}
		}
		return "", nil
	}
	switch p.AnalysisMode {
	case AnalysisReplace:
		analysis, err := opensearchbackend.ParseAnalysis([]byte(p.Analysis))
		if err != nil {
			return "", &fielderr.Invalid{Field: FieldAnalysis, Err: err}
		}
		return analysis, nil
	case AnalysisDefault:
		return "", nil
	default:
		return current, nil
	}
}

// localeAnalyses answers the definitions of single languages the row ends up
// holding, given the ones it holds now. The SQL engine keeps none.
func (p SaveParams) localeAnalyses(settings Settings, current map[string]string) (map[string]string, error) {
	analyses := maps.Clone(current)
	named := make(map[string]bool, len(p.LocaleAnalyses))
	for index, update := range p.LocaleAnalyses {
		code := strings.TrimSpace(update.Locale)
		switch {
		case !slices.Contains(IndexLocales, code):
			return nil, &fielderr.Invalid{Field: LocaleAnalysisField(index, "locale"), Err: UnknownLocaleError(code)}
		case named[code]:
			return nil, &fielderr.Invalid{Field: LocaleAnalysisField(index, "locale"), Err: &LocaleError{Locale: code, Err: errLocaleNamedTwice}}
		case !update.Mode.known():
			return nil, &fielderr.Invalid{Field: LocaleAnalysisField(index, "mode"), Err: &LocaleError{Locale: code, Err: fmt.Errorf("%w: %d", errInvalidAnalysisMode, update.Mode)}}
		case update.Mode == AnalysisReplace && !settings.Engine.HasIndex():
			return nil, &fielderr.Invalid{Field: LocaleAnalysisField(index, "analysis"), Err: &LocaleError{Locale: code, Err: errSQLTakesNoAnalysis}}
		}
		named[code] = true
		switch update.Mode {
		case AnalysisReplace:
			analysis, err := opensearchbackend.ParseAnalysis([]byte(update.Analysis))
			if err != nil {
				return nil, &fielderr.Invalid{Field: LocaleAnalysisField(index, "analysis"), Err: &LocaleError{Locale: code, Err: err}}
			}
			if analyses == nil {
				analyses = map[string]string{}
			}
			analyses[code] = analysis
		case AnalysisDefault:
			delete(analyses, code)
		}
	}
	if !settings.Engine.HasIndex() {
		return nil, nil
	}
	return analyses, nil
}

// localeField names the field a refusal of the definition of locale is
// reported on: the change of the request that names the language, or the whole
// list when the request kept a saved one without naming it.
func (p SaveParams) localeField(locale string) string {
	for index, update := range p.LocaleAnalyses {
		if strings.TrimSpace(update.Locale) == locale {
			return LocaleAnalysisField(index, "analysis")
		}
	}
	return FieldLocaleAnalyses
}

// sameAnalyses reports whether params build the index of every language with
// the analysis serving built it with, which is what lets a save on the target
// the search answers from serve at once.
func sameAnalyses(params dbmodels.UpdatePlatformSearchConfigParams, serving ServingSettings) bool {
	own := decodeLocaleAnalyses(params.LocaleAnalyses.String)
	for _, locale := range IndexLocales {
		if analysisFor(params.Analysis.String, own, locale) != analysisFor(serving.Analysis, serving.LocaleAnalyses, locale) {
			return false
		}
	}
	return true
}

// analysisCheck is a definition a save writes that the engine has not built an
// index from yet, and the field its refusal is reported on. locale is empty
// for the shared one.
type analysisCheck struct {
	analysis string
	field    string
	locale   string
}

// analysisChecks lists each analysis a save changes, or takes from current to
// another target: the shared analysis first, and then each language's own in
// the order of IndexLocales. The default taken to a target of its own is left
// to the connection test, which names the plugins it needs.
func (p SaveParams) analysisChecks(settings Settings, params dbmodels.UpdatePlatformSearchConfigParams, current dbmodels.PlatformSearchConfig) []analysisCheck {
	if !settings.Engine.HasIndex() {
		return nil
	}
	moved := settings.Target() != FromConfig(current).Target()
	var checks []analysisCheck
	if analysis := params.Analysis.String; analysis != current.Analysis.String || moved && analysis != "" {
		checks = append(checks, analysisCheck{analysis: analysis, field: FieldAnalysis})
	}
	own, saved := decodeLocaleAnalyses(params.LocaleAnalyses.String), decodeLocaleAnalyses(current.LocaleAnalyses.String)
	for _, locale := range IndexLocales {
		if analysis, ok := own[locale]; ok && (moved || analysis != saved[locale]) {
			checks = append(checks, analysisCheck{analysis: analysis, field: p.localeField(locale), locale: locale})
		}
	}
	return checks
}

// checkAnalyses has the engine create an empty index from each analysis
// planned checks, and drop it again: a definition the engine refuses is
// refused here, with the engine's reason, rather than by the build that would
// follow.
func checkAnalyses(ctx context.Context, settings Settings, planned change, encryptor SecretManager) error {
	if len(planned.checks) == 0 {
		return nil
	}

	cfg := opensearchbackend.Config{URL: settings.URL, Index: settings.Index, Username: settings.Username}
	if encrypted := planned.params.PasswordEncrypted.String; encrypted != "" {
		if encryptor == nil {
			return ErrSecretManagerUnavailable
		}
		password, err := encryptor.DecryptString(PasswordBinding, encrypted)
		if err != nil {
			return fmt.Errorf("decrypt the search engine password: %w", err)
		}
		cfg.Password = password
	}
	for _, c := range planned.checks {
		cfg.Analysis = c.analysis
		checkCtx, cancel := context.WithTimeout(ctx, connectTimeout)
		err := opensearchbackend.CheckAnalysis(checkCtx, cfg)
		cancel()
		var refused *opensearchbackend.AnalysisRefusedError
		switch {
		case errors.As(err, &refused) && c.locale != "":
			return &fielderr.Invalid{Field: c.field, Err: &LocaleError{Locale: c.locale, Err: refused}}
		case errors.As(err, &refused):
			return &fielderr.Invalid{Field: c.field, Err: refused}
		case err != nil:
			return fmt.Errorf("%w: %w", ErrAnalysisUnchecked, err)
		}
	}
	return nil
}

// Changes reports whether [Save] would write p over the stored row, refusing
// p as Save would. It reads without locking, so a caller that decides on it,
// such as one that tests only an engine it is about to change, can be raced by
// another save; Save itself does not depend on it.
func Changes(ctx context.Context, q Querier, encryptor SecretManager, p SaveParams) (bool, error) {
	if err := p.Validate(); err != nil {
		return false, err
	}
	current, found, err := Get(ctx, q)
	if err != nil || !found {
		return !found, err
	}
	params, err := configParams(Normalize(p.Settings), p, current, encryptor)
	if err != nil {
		return false, err
	}
	return params != storedParams(current), nil
}

// configParams resolves the password and the analysis the row ends up
// holding, and refuses a credential that is only half stated, or whose halves
// no longer belong together. current is the zero row when nothing is saved
// yet. Serve is left for the caller to decide.
func configParams(settings Settings, p SaveParams, current dbmodels.PlatformSearchConfig, encryptor SecretManager) (dbmodels.UpdatePlatformSearchConfigParams, error) {
	analysis, err := p.analysis(settings, current.Analysis.String)
	if err != nil {
		return dbmodels.UpdatePlatformSearchConfigParams{}, err
	}
	analyses, err := p.localeAnalyses(settings, decodeLocaleAnalyses(current.LocaleAnalyses.String))
	if err != nil {
		return dbmodels.UpdatePlatformSearchConfigParams{}, err
	}
	localeAnalyses, err := encodeLocaleAnalyses(analyses)
	if err != nil {
		return dbmodels.UpdatePlatformSearchConfigParams{}, err
	}
	encrypted, err := resolvePassword(settings, p.SecretMode, p.Password, current, encryptor)
	if err != nil {
		return dbmodels.UpdatePlatformSearchConfigParams{}, err
	}
	return dbmodels.UpdatePlatformSearchConfigParams{
		Engine:            string(settings.Engine),
		Url:               nullable(settings.URL),
		IndexAlias:        nullable(settings.Index),
		Username:          nullable(settings.Username),
		PasswordEncrypted: nullable(encrypted),
		Analysis:          nullable(analysis),
		LocaleAnalyses:    nullable(localeAnalyses),
	}, nil
}

// resolvePassword answers the ciphertext the password column holds after a
// save of settings: the one already there, a newly encrypted one, or nothing.
// The one already there is kept only for the URL and the username it was saved
// with, so a save that moves the engine has to state the password again, and
// is refused here otherwise, before any analysis is checked at the new URL.
func resolvePassword(settings Settings, mode secretupdate.Mode, password string, current dbmodels.PlatformSearchConfig, encryptor SecretManager) (string, error) {
	username := settings.Username
	resolved, err := secretupdate.Resolve(mode, password, &fielderr.Invalid{Field: FieldPassword, Err: ErrPasswordRequired})
	if err != nil {
		if errors.Is(err, secretupdate.ErrInvalidMode) {
			return "", &fielderr.Invalid{Field: FieldPasswordUpdateMode, Err: err}
		}
		return "", err
	}
	if username == "" {
		// No username is no credential, so a password stated with none is
		// half of one, and a stored one goes with the username it belonged to.
		if resolved == secretupdate.Replace {
			return "", &fielderr.Invalid{Field: FieldUsername, Err: ErrUsernameRequired}
		}
		return "", nil
	}
	existing := strings.TrimSpace(current.PasswordEncrypted.String)
	switch resolved {
	case secretupdate.Clear:
		return "", &fielderr.Invalid{Field: FieldPassword, Err: ErrPasswordRequired}
	case secretupdate.Unchanged:
		return keptPassword(settings, FromConfig(current).Settings, existing)
	}
	// The same password sent again keeps the stored ciphertext, so a form
	// that always sends it does not move the revision.
	decrypter, _ := encryptor.(secretupdate.Decrypter)
	if username == current.Username.String && secretupdate.KeepIfSame(resolved, strings.TrimSpace(password), existing, decrypter, PasswordBinding) == secretupdate.Unchanged {
		return existing, nil
	}
	if encryptor == nil {
		return "", ErrSecretManagerUnavailable
	}
	encrypted, err := encryptor.EncryptString(PasswordBinding, strings.TrimSpace(password))
	if err != nil {
		return "", fmt.Errorf("encrypt the search engine password: %w", err)
	}
	return encrypted, nil
}

// keptPassword answers the stored ciphertext for settings that state no
// password of their own. The stored password is a secret the settings RPCs
// never answer with, so it is kept, and sent, only with the URL and the
// username it was saved with.
func keptPassword(settings, saved Settings, savedEncrypted string) (string, error) {
	savedEncrypted = strings.TrimSpace(savedEncrypted)
	switch {
	case savedEncrypted == "":
		return "", &fielderr.Invalid{Field: FieldPassword, Err: ErrPasswordRequired}
	case settings.Username != saved.Username:
		return "", &fielderr.Invalid{Field: FieldPassword, Err: ErrUsernameChanged}
	case settings.URL != saved.URL:
		return "", &fielderr.Invalid{Field: FieldPassword, Err: ErrURLChanged}
	}
	return savedEncrypted, nil
}

func storedParams(row dbmodels.PlatformSearchConfig) dbmodels.UpdatePlatformSearchConfigParams {
	return dbmodels.UpdatePlatformSearchConfigParams{
		Engine:            row.Engine,
		Url:               row.Url,
		IndexAlias:        row.IndexAlias,
		Username:          row.Username,
		PasswordEncrypted: row.PasswordEncrypted,
		Analysis:          row.Analysis,
		LocaleAnalyses:    row.LocaleAnalyses,
	}
}
