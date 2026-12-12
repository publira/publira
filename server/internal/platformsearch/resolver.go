package platformsearch

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/publira/publira/server/internal/catalogsearch/opensearchbackend"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/secretcrypto"
)

// RefreshInterval is how long a Resolver keeps answering from one read of the
// row, and so how long a change takes to reach the processes that search.
const RefreshInterval = 30 * time.Second

// connectTimeout bounds how long opening an engine waits for it to answer.
const connectTimeout = 30 * time.Second

// Decrypter decrypts a stored password.
type Decrypter interface {
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

// ResolverConfig is what a Resolver reads with.
type ResolverConfig struct {
	Queries Querier
	// Secrets decrypts a stored password. Nil is a process started without
	// encryption keys, which can still use an engine reached without one.
	Secrets Decrypter
	// Interval overrides RefreshInterval. Zero keeps the default; a negative
	// value rereads the row on every call.
	Interval time.Duration
	Logger   *slog.Logger
}

// Resolver answers the engines the saved row names, opening each one once and
// keeping it for as long as the row names it.
type Resolver struct {
	queries  Querier
	secrets  Decrypter
	interval time.Duration
	now      func() time.Time
	logger   *slog.Logger

	mu sync.Mutex
	// read says the row has been read at least once, successfully.
	read       bool
	row        dbmodels.PlatformSearchConfig
	found      bool
	nextReadAt time.Time
	open       map[openKey]*opensearchbackend.Backend
	// unindexed are the languages each open backend has been found to keep no
	// index for, which has been logged once.
	unindexed map[unindexedKey]struct{}
}

type unindexedKey struct {
	backend *opensearchbackend.Backend
	locale  string
}

// openKey tells apart the configurations a Resolver opens a backend for: a
// Config holds a slice, which a map cannot key on.
type openKey struct {
	url, username, password, index, analysis, localeAnalyses, locales string
}

func keyOf(cfg opensearchbackend.Config) openKey {
	// Each analysis is what ParseAnalysis answered, so encoding them cannot
	// fail; and if it did, an empty key only reopens the backend.
	localeAnalyses, _ := encodeLocaleAnalyses(cfg.LocaleAnalyses)
	return openKey{
		url:            cfg.URL,
		username:       cfg.Username,
		password:       cfg.Password,
		index:          cfg.Index,
		analysis:       cfg.Analysis,
		localeAnalyses: localeAnalyses,
		locales:        strings.Join(cfg.Locales, ","),
	}
}

// NewResolver returns a Resolver over cfg.
func NewResolver(cfg ResolverConfig) *Resolver {
	interval := cfg.Interval
	switch {
	case interval == 0:
		interval = RefreshInterval
	case interval < 0:
		interval = 0
	}
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Resolver{
		queries:   cfg.Queries,
		secrets:   cfg.Secrets,
		interval:  interval,
		now:       time.Now,
		logger:    logger,
		open:      map[openKey]*opensearchbackend.Backend{},
		unindexed: map[unindexedKey]struct{}{},
	}
}

// Serving answers the backend the search answers from, nil on the SQL engine.
func (r *Resolver) Serving(ctx context.Context) (*opensearchbackend.Backend, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.refresh(ctx); err != nil {
		return nil, err
	}
	stored := r.stored()
	if !stored.Serving.Engine.HasIndex() {
		r.prune()
		return nil, nil
	}
	cfg, err := r.config(stored.Serving.Settings, r.row.ServingPasswordEncrypted.String, analyses{shared: stored.Serving.Analysis, own: stored.Serving.LocaleAnalyses}, stored.Serving.Locales)
	if err != nil {
		return nil, err
	}
	backend, err := r.backend(ctx, cfg, false)
	r.prune(cfg)
	return backend, err
}

// ServingIn answers the backend a search in locale answers from: the one
// Serving answers, nil on the SQL engine and while that backend has no index
// for locale. A language the serving indices were built without is one a
// release added, whose build has not completed yet or keeps failing; it is
// searched on the SQL engine meanwhile, which logs once for each serving
// configuration.
func (r *Resolver) ServingIn(ctx context.Context, locale string) (*opensearchbackend.Backend, error) {
	backend, err := r.Serving(ctx)
	if err != nil || backend == nil {
		return nil, err
	}
	if backend.Searches(locale) {
		return backend, nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	key := unindexedKey{backend: backend, locale: locale}
	if _, logged := r.unindexed[key]; !logged {
		r.unindexed[key] = struct{}{}
		r.logger.WarnContext(ctx, "searching a language the catalog indices were built without on the SQL engine until a build adds its index", "locale", locale, "index", backend.Index())
	}
	return nil, nil
}

// Targets are the backends a catalog write goes to.
type Targets struct {
	// Serving is the backend the search answers from, nil while the search is
	// on the SQL engine.
	Serving *opensearchbackend.Backend
	// Building is the backend being built on a target of its own, nil while no
	// such build is due.
	Building *opensearchbackend.Backend
}

// Targets answers every backend a catalog write goes to: the one the search
// answers from, and the one being built while a build is due on a target of
// its own or for other locales than the search answers from. A build on the
// target the search answers from, of another analysis, fills new indices
// behind the same aliases and writes every tenant again once it has moved
// them, so the writes go to the serving aliases alone meanwhile. One for other
// locales writes behind aliases the search does not read yet, which a process
// that has not read the row since the build moved the search keeps writing
// to as well. A target whose
// build failed is left out, so an engine that refused the index does not hold
// up every write until an operator fixes it; the build that follows the fix
// writes the whole catalog there anyway.
func (r *Resolver) Targets(ctx context.Context) (Targets, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.refresh(ctx); err != nil {
		return Targets{}, err
	}
	stored := r.stored()
	var configs []opensearchbackend.Config
	var targets Targets
	add := func(settings Settings, encrypted string, analysis analyses, locales []string, building bool) (*opensearchbackend.Backend, error) {
		cfg, err := r.config(settings, encrypted, analysis, locales)
		if err != nil {
			return nil, err
		}
		backend, err := r.backend(ctx, cfg, building)
		if err != nil {
			return nil, err
		}
		configs = append(configs, cfg)
		return backend, nil
	}
	if stored.Serving.Engine.HasIndex() {
		backend, err := add(stored.Serving.Settings, r.row.ServingPasswordEncrypted.String, analyses{shared: stored.Serving.Analysis, own: stored.Serving.LocaleAnalyses}, stored.Serving.Locales, false)
		if err != nil {
			return Targets{}, err
		}
		targets.Serving = backend
	}
	if stored.State == Building && stored.Engine.HasIndex() && (stored.Target() != stored.Serving.Target() || !stored.Serving.indicesCurrent()) {
		backend, err := add(stored.Settings, r.row.PasswordEncrypted.String, analyses{shared: stored.Analysis, own: stored.LocaleAnalyses}, IndexLocales, true)
		if err != nil {
			return Targets{}, err
		}
		targets.Building = backend
	}
	r.prune(configs...)
	return targets, nil
}

// refresh rereads the row once the interval has passed. A failed reread keeps
// the row read last; only a process that has never read one fails.
func (r *Resolver) refresh(ctx context.Context) error {
	now := r.now()
	if r.read && now.Before(r.nextReadAt) {
		return nil
	}
	if r.queries == nil {
		return errors.New("platformsearch: queries is nil")
	}
	row, found, err := Get(ctx, r.queries)
	switch {
	case err != nil && !r.read:
		return err
	case err != nil:
		r.logger.WarnContext(ctx, "serving the last platform search configuration read", "error", err)
	default:
		if r.read && (r.found != found || r.row.Revision != row.Revision || r.row.ServingRevision != row.ServingRevision) {
			r.logger.InfoContext(ctx, "platform search configuration loaded", "revision", row.Revision, "serving_revision", row.ServingRevision)
		}
		r.read, r.row, r.found = true, row, found
	}
	r.nextReadAt = now.Add(r.interval)
	return nil
}

func (r *Resolver) stored() Stored {
	if !r.found {
		return Unsaved()
	}
	return FromConfig(r.row)
}

// analyses are what a configuration builds the indices it creates with: the
// shared analysis, and those of single languages in its place.
type analyses struct {
	shared string
	own    map[string]string
}

// config is the client configuration of settings, with encrypted decrypted,
// the analyses an index it creates is built with, and the languages it keeps
// an index for.
func (r *Resolver) config(settings Settings, encrypted string, analysis analyses, locales []string) (opensearchbackend.Config, error) {
	cfg := opensearchbackend.Config{
		URL:            settings.URL,
		Index:          settings.Index,
		Username:       settings.Username,
		Analysis:       analysis.shared,
		LocaleAnalyses: analysis.own,
		Locales:        locales,
	}
	if strings.TrimSpace(encrypted) == "" {
		return cfg, nil
	}
	if r.secrets == nil {
		return opensearchbackend.Config{}, ErrSecretManagerUnavailable
	}
	password, err := r.secrets.DecryptString(PasswordBinding, strings.TrimSpace(encrypted))
	if err != nil {
		return opensearchbackend.Config{}, fmt.Errorf("decrypt the search engine password: %w", err)
	}
	cfg.Password = password
	return cfg, nil
}

// backend opens cfg's engine once and answers the same backend after that.
//
// The engine the search answers from has its index already, so it is opened
// without a request: one that has stopped answering fails each search on the
// search's own timeout, rather than holding every caller of the resolver for
// a connection attempt. One being built may not have it yet, and a write to an
// alias nothing has created would create an index of that name with whatever
// mapping the document implies, so it is connected to and its index ensured
// first. A failed open is not kept, so the next call tries again.
func (r *Resolver) backend(ctx context.Context, cfg opensearchbackend.Config, building bool) (*opensearchbackend.Backend, error) {
	if backend, ok := r.open[keyOf(cfg)]; ok {
		return backend, nil
	}
	var backend *opensearchbackend.Backend
	var err error
	if building {
		connectCtx, cancel := context.WithTimeout(ctx, connectTimeout)
		backend, err = opensearchbackend.New(connectCtx, cfg)
		cancel()
	} else {
		backend, err = opensearchbackend.Open(cfg)
	}
	if err != nil {
		return nil, err
	}
	r.open[keyOf(cfg)] = backend
	return backend, nil
}

// prune drops every open backend but keep's, which is what the row names now,
// and what was logged about the ones it drops.
func (r *Resolver) prune(keep ...opensearchbackend.Config) {
	for key := range r.open {
		kept := false
		for _, k := range keep {
			kept = kept || key == keyOf(k)
		}
		if !kept {
			delete(r.open, key)
		}
	}
	open := slices.Collect(maps.Values(r.open))
	for key := range r.unindexed {
		if !slices.Contains(open, key.backend) {
			delete(r.unindexed, key)
		}
	}
}
