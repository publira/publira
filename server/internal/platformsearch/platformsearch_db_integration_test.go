package platformsearch_test

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/opensearch-project/opensearch-go/v5"
	"github.com/opensearch-project/opensearch-go/v5/opensearchapi"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/catalogindex"
	"github.com/publira/publira/server/internal/catalogsearch"
	"github.com/publira/publira/server/internal/catalogsearch/opensearchbackend"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

const testSurface = "web"

func testEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	manager, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{7}, 32)}, "k1")
	if err != nil {
		t.Fatalf("secretcrypto.NewManager: %v", err)
	}
	return manager
}

// sqlMarker stands in for the SQL backend: whatever it answers names it, so a
// test can tell which engine a search reached.
type sqlMarker struct{ id uuid.UUID }

func (m sqlMarker) page() catalogsearch.Page { return catalogsearch.Page{IDs: []uuid.UUID{m.id}} }

func (m sqlMarker) SearchSeries(context.Context, catalogsearch.SeriesRequest) (catalogsearch.Page, error) {
	return m.page(), nil
}

func (m sqlMarker) SearchCreators(context.Context, catalogsearch.Request) (catalogsearch.Page, error) {
	return m.page(), nil
}

func (m sqlMarker) SearchLabels(context.Context, catalogsearch.Request) (catalogsearch.Page, error) {
	return m.page(), nil
}

type env struct {
	pg       *testutil.PostgresEnv
	engine   testutil.SearchEngine
	platform *dbmodels.Queries
	secrets  *secretcrypto.Manager
	marker   sqlMarker
	searcher platformsearch.Searcher
	tenantID uuid.UUID
	// locale is the tenant's default locale, which a search is made in.
	locale string
}

// newEnv is a test's database and engine, OpenSearch unless engine names
// another.
func newEnv(t *testing.T, engine ...testutil.SearchEngine) *env {
	t.Helper()
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	search := testutil.SearchEngine{Name: string(platformsearch.EngineOpenSearch)}
	if len(engine) > 0 {
		search = engine[0]
	} else {
		search.URL = testutil.StartOpenSearch(t).URL
	}
	secrets := testEncryptor(t)
	platform := pg.OpenPlatformDB(t)
	marker := sqlMarker{id: uuid.New()}
	tenant := pg.SeedTenant(t, "SEARCHSET001", "search-settings.example.com", "Search Settings Tenant")
	return &env{
		pg:       pg,
		engine:   search,
		platform: dbmodels.New(platform),
		secrets:  secrets,
		marker:   marker,
		searcher: platformsearch.Searcher{
			Resolver: platformsearch.NewResolver(platformsearch.ResolverConfig{
				Queries:  dbmodels.New(platform),
				Secrets:  secrets,
				Interval: -1,
			}),
			SQL: marker,
		},
		tenantID: tenant.ID,
		locale:   tenant.DefaultLocale,
	}
}

// alias is an alias of the test's own on the shared node, whose indices are
// deleted once the test is done.
func (e *env) alias(t *testing.T) string {
	t.Helper()
	alias := "catalog-settings-test-" + uuid.NewString()
	client := e.client(t)
	t.Cleanup(func() {
		resp, err := client.Indices.Get(context.Background(), &opensearchapi.IndicesGetReq{Indices: []string{alias + "*"}})
		if err != nil || resp.Entries == nil {
			return
		}
		if indices := slices.Collect(maps.Keys(resp.Entries)); len(indices) > 0 {
			_, _ = client.Indices.Delete(context.Background(), &opensearchapi.IndicesDeleteReq{Indices: indices})
		}
	})
	return alias
}

func (e *env) client(t *testing.T) *opensearchapi.Client {
	t.Helper()
	client, err := opensearchapi.NewClient(opensearchapi.Config{Client: opensearch.Config{Addresses: []string{e.engine.URL}, DiscoverNodesOnStart: new(false)}})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	return client
}

func (e *env) save(t *testing.T, settings platformsearch.Settings) dbmodels.PlatformSearchConfig {
	t.Helper()
	saved, err := platformsearch.Save(context.Background(), e.pg.OpenPlatformDB(t), slog.Default(), e.secrets, auditlog.SystemPlatformActor, platformsearch.SaveParams{Settings: settings})
	if err != nil {
		t.Fatalf("Save(%+v): %v", settings, err)
	}
	return saved
}

func (e *env) build(t *testing.T) (platformsearch.BuildResult, error) {
	t.Helper()
	return platformsearch.Build(context.Background(), platformsearch.BuildParams{DB: e.pg.OpenContentStatsDB(t), Secrets: e.secrets})
}

func (e *env) searchSeries(t *testing.T, query string) []uuid.UUID {
	t.Helper()
	return e.searchSeriesIn(t, e.locale, query)
}

func (e *env) searchSeriesIn(t *testing.T, locale, query string) []uuid.UUID {
	t.Helper()
	page, err := e.searcher.SearchSeries(context.Background(), catalogsearch.SeriesRequest{Request: catalogsearch.Request{
		TenantID: e.tenantID, Surface: testSurface, Query: query, Locale: locale, Limit: 10,
	}})
	if err != nil {
		t.Fatalf("SearchSeries(%q in %s): %v", query, locale, err)
	}
	return page.IDs
}

func (e *env) stored(t *testing.T) platformsearch.Stored {
	t.Helper()
	row, found, err := platformsearch.Get(context.Background(), e.platform)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if !found {
		return platformsearch.Unsaved()
	}
	return platformsearch.FromConfig(row)
}

func openSearch(url, alias string) platformsearch.Settings {
	return platformsearch.Settings{Engine: platformsearch.EngineOpenSearch, URL: url, Index: alias}
}

// saved is the engine's settings on alias.
func (e *env) saved(alias string) platformsearch.Settings {
	return platformsearch.Settings{Engine: platformsearch.Engine(e.engine.Name), URL: e.engine.URL, Index: alias}
}

// A switch to OpenSearch does not leave the storefront answering from an empty
// index: the search stays on SQL while the index is built from the database,
// moves onto it once the build completes, and moves back to SQL as soon as SQL
// is saved again. The Elasticsearch node has no plugin installed, so there the
// default builds the index of every language on an engine as its official
// image ships it.
func TestDBTheSearchMovesOntoAnEngineOnceItsIndexIsBuilt(t *testing.T) {
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		testTheSearchMovesOntoAnEngineOnceItsIndexIsBuilt(t, newEnv(t, engine))
	})
}

func testTheSearchMovesOntoAnEngineOnceItsIndexIsBuilt(t *testing.T, e *env) {
	series := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET002", Title: "Seed Garden", Published: true})
	alias := e.alias(t)

	if got := e.searchSeries(t, "Seed"); !slices.Equal(got, []uuid.UUID{e.marker.id}) {
		t.Fatalf("search before any save = %v, want the SQL engine's answer", got)
	}

	saved := e.save(t, e.saved(alias))
	if stored := platformsearch.FromConfig(saved); stored.State != platformsearch.Building || stored.Serving.Engine != platformsearch.EngineSQL {
		t.Fatalf("saved = %+v, want a build due and the search still on sql", stored)
	}
	if got := e.searchSeries(t, "Seed"); !slices.Equal(got, []uuid.UUID{e.marker.id}) {
		t.Fatalf("search while the build is due = %v, want the SQL engine's answer", got)
	}

	result, err := e.build(t)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if !result.Built || !result.Serving || result.Alias != alias {
		t.Fatalf("Build = %+v, want the index built behind %s and served", result, alias)
	}
	if stored := e.stored(t); stored.State != platformsearch.Serving || stored.Serving.Engine != platformsearch.Engine(e.engine.Name) || stored.Serving.Revision != saved.Revision {
		t.Fatalf("stored = %+v, want the search on the saved revision", stored)
	}
	if got := e.searchSeries(t, "Seed"); !slices.Equal(got, []uuid.UUID{series.ID}) {
		t.Fatalf("search after the build = %v, want %v from %s", got, series.ID, e.engine.Name)
	}

	// A pass with nothing to build does nothing.
	if result, err := e.build(t); err != nil || result.Built {
		t.Fatalf("Build with nothing due = (%+v, %v), want nothing built", result, err)
	}

	back := e.save(t, platformsearch.Settings{Engine: platformsearch.EngineSQL})
	if stored := platformsearch.FromConfig(back); stored.State != platformsearch.Serving || stored.Serving.Engine != platformsearch.EngineSQL {
		t.Fatalf("saved = %+v, want the search back on sql at once", stored)
	}
	if got := e.searchSeries(t, "Seed"); !slices.Equal(got, []uuid.UUID{e.marker.id}) {
		t.Fatalf("search after saving sql = %v, want the SQL engine's answer", got)
	}
}

// A build that fails leaves the search where it was and says why, and the
// worker stops writing to an engine that refused the index, so the events keep
// draining.
func TestDBAFailedBuildLeavesTheSearchWhereItWas(t *testing.T) {
	e := newEnv(t)
	unreachable := "http://" + testutil.UnreachableAddr(t)
	e.save(t, openSearch(unreachable, "publira-catalog"))

	if _, err := e.build(t); err == nil {
		t.Fatal("Build against an engine that does not answer succeeded")
	}
	stored := e.stored(t)
	if stored.State != platformsearch.BuildFailed || stored.Failure == nil || stored.Failure.Error == "" {
		t.Fatalf("stored = %+v, want the failure recorded", stored)
	}
	if stored.Serving.Engine != platformsearch.EngineSQL {
		t.Fatalf("serving = %+v, want the search still on sql", stored.Serving)
	}
	if got := e.searchSeries(t, "Seed"); !slices.Equal(got, []uuid.UUID{e.marker.id}) {
		t.Fatalf("search after a failed build = %v, want the SQL engine's answer", got)
	}

	indexer := platformsearch.Indexer{
		DB:       e.pg.OpenOutboxDB(t),
		Resolver: platformsearch.NewResolver(platformsearch.ResolverConfig{Queries: dbmodels.New(e.pg.OpenOutboxDB(t)), Interval: -1}),
	}
	// Nothing was written where the search answers from, so the storefront's
	// cached searches are not owed a drop.
	if searched, err := indexer.Sync(context.Background(), e.tenantID, string(opensearchbackend.KindSeries), uuid.New()); err != nil || searched {
		t.Fatalf("Sync after a failed build = (%v, %v), want the event done with nothing searched written", searched, err)
	}

	// Saving again clears the failure, since nothing is building that
	// revision any more.
	if stored := platformsearch.FromConfig(e.save(t, openSearch(unreachable, "publira-other"))); stored.State != platformsearch.Building || stored.Failure != nil {
		t.Fatalf("saved = %+v, want a build due and no failure", stored)
	}
}

// A build whose writing of every tenant fails once the search has moved onto
// its indices leaves that writing due, and the next pass does it, so a write
// made during the build reaches the search without an operator rebuilding the
// index, and the pass after that finds nothing due.
func TestDBAResyncThatFailedAfterTheMoveIsRetriedByTheNextBuild(t *testing.T) {
	e := newEnv(t)
	e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET004", Title: "Seed Garden", Published: true})
	alias := e.alias(t)

	// The engine refuses every bulk write while refusing is on and the row
	// says the search answers from the saved revision, which is from the move
	// on: the build fills its indices, and the writing after the move fails.
	var refusing atomic.Bool
	target, err := url.Parse(e.engine.URL)
	if err != nil {
		t.Fatalf("parse %s: %v", e.engine.URL, err)
	}
	upstream := httputil.NewSingleHostReverseProxy(target)
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if refusing.Load() && strings.Contains(r.URL.Path, "_bulk") {
			row, err := e.platform.GetPlatformSearchConfig(r.Context())
			if err != nil || row.ServingRevision == row.Revision {
				http.Error(w, "refused", http.StatusServiceUnavailable)
				return
			}
		}
		upstream.ServeHTTP(w, r)
	}))
	t.Cleanup(engine.Close)

	e.save(t, openSearch(engine.URL, alias))
	refusing.Store(true)
	result, err := e.build(t)
	if err == nil {
		t.Fatal("Build whose writing after the move was refused succeeded")
	}
	if !result.Serving || result.Resynced {
		t.Fatalf("Build = %+v, want the search moved and the writing not done", result)
	}
	if stored := e.stored(t); stored.State != platformsearch.Serving || !stored.Serving.ResyncDue {
		t.Fatalf("stored = %+v, want the search on the build with the writing due", stored)
	}

	// A series written while the writing was refused, as one drained to the
	// previous engine during the build would be, is not in the index yet.
	late := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET005", Title: "Late Orchard", Published: true})
	if got := e.searchSeries(t, "Orchard"); len(got) != 0 {
		t.Fatalf("search before the next pass = %v, want nothing", got)
	}

	refusing.Store(false)
	result, err = e.build(t)
	if err != nil {
		t.Fatalf("Build with the writing due: %v", err)
	}
	if result.Built || !result.Resynced {
		t.Fatalf("Build with the writing due = %+v, want every tenant written again and nothing built", result)
	}
	if stored := e.stored(t); stored.State != platformsearch.Serving || stored.Serving.ResyncDue {
		t.Fatalf("stored = %+v, want nothing due", stored)
	}
	if _, err := e.client(t).Indices.Refresh(context.Background(), &opensearchapi.IndicesRefreshReq{Indices: []string{alias + "-*"}}); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if got := e.searchSeries(t, "Orchard"); !slices.Equal(got, []uuid.UUID{late.ID}) {
		t.Fatalf("search after the next pass = %v, want %v", got, late.ID)
	}

	if result, err := e.build(t); err != nil || result.Built || result.Resynced {
		t.Fatalf("Build with nothing due = (%+v, %v), want nothing done", result, err)
	}
}

// A release that adds a language leaves the search on indices built without
// it until a build adds its index. A search in that language answers from the
// SQL engine meanwhile instead of failing, and says so once in the log, while
// every other language keeps its index.
func TestDBASearchInALanguageWithNoIndexAnswersFromSQL(t *testing.T) {
	e := newEnv(t)
	series := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET003", Title: "Seed Garden", Published: true})
	saved := e.save(t, e.saved(e.alias(t)))
	if _, err := e.build(t); err != nil {
		t.Fatalf("Build: %v", err)
	}
	added := platformsearch.IndexLocales[slices.IndexFunc(platformsearch.IndexLocales, func(locale string) bool { return locale != e.locale })]
	built := slices.DeleteFunc(slices.Clone(platformsearch.IndexLocales), func(locale string) bool { return locale == added })
	if _, err := dbmodels.New(e.pg.OpenContentStatsDB(t)).ServePlatformSearchConfig(context.Background(), dbmodels.ServePlatformSearchConfigParams{Revision: saved.Revision, Locales: built, DefaultAnalysisVersion: opensearchbackend.DefaultAnalysisVersion}); err != nil {
		t.Fatalf("serve the indices of %v: %v", built, err)
	}

	var logs bytes.Buffer
	searcher := platformsearch.Searcher{
		Resolver: platformsearch.NewResolver(platformsearch.ResolverConfig{
			Queries:  e.platform,
			Secrets:  e.secrets,
			Interval: -1,
			Logger:   slog.New(slog.NewTextHandler(&logs, nil)),
		}),
		SQL: e.marker,
	}
	search := func(locale string) []uuid.UUID {
		t.Helper()
		page, err := searcher.SearchSeries(context.Background(), catalogsearch.SeriesRequest{Request: catalogsearch.Request{
			TenantID: e.tenantID, Surface: testSurface, Query: "Seed", Locale: locale, Limit: 10,
		}})
		if err != nil {
			t.Fatalf("SearchSeries in %s: %v", locale, err)
		}
		return page.IDs
	}
	for range 2 {
		if got := search(added); !slices.Equal(got, []uuid.UUID{e.marker.id}) {
			t.Fatalf("search in %s = %v, want the SQL engine's answer", added, got)
		}
	}
	if got := search(e.locale); !slices.Equal(got, []uuid.UUID{series.ID}) {
		t.Fatalf("search in %s = %v, want %v from its index", e.locale, got, series.ID)
	}
	if lines := strings.Count(logs.String(), "locale="+added); lines != 1 {
		t.Fatalf("logged %d times about %s, want once:\n%s", lines, added, logs.String())
	}
}

// While a build is due the worker writes every catalog change into the index
// the search answers from and into the one being built, so neither misses a
// write that commits while the other is in use. The write the search answers
// from is reported, and can be found by the time it is: the drop of the
// storefront's cached searches follows it, and a search that drop lets through
// must not be answered from the index as it was.
func TestDBTheIndexerWritesIntoBothEnginesWhileABuildIsDue(t *testing.T) {
	e := newEnv(t)
	first, second := e.alias(t), e.alias(t)
	e.save(t, openSearch(e.engine.URL, first))
	if _, err := e.build(t); err != nil {
		t.Fatalf("Build: %v", err)
	}
	e.save(t, openSearch(e.engine.URL, second))

	series := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET003", Title: "Seed Garden", Published: true})
	outbox := e.pg.OpenOutboxDB(t)
	indexer := platformsearch.Indexer{
		DB:       outbox,
		Resolver: platformsearch.NewResolver(platformsearch.ResolverConfig{Queries: dbmodels.New(outbox), Secrets: e.secrets, Interval: -1}),
	}
	searched, err := indexer.Sync(context.Background(), e.tenantID, string(opensearchbackend.KindSeries), series.ID)
	if err != nil || !searched {
		t.Fatalf("Sync = (%v, %v), want a write the search answers from", searched, err)
	}

	client := e.client(t)
	for _, alias := range []string{first, second} {
		// The index being built is not searched yet, so nothing waited for
		// it to show the write.
		if alias == second {
			if _, err := client.Indices.Refresh(context.Background(), &opensearchapi.IndicesRefreshReq{Indices: []string{alias + "-*"}}); err != nil {
				t.Fatalf("refresh %s: %v", alias, err)
			}
		}
		backend, err := opensearchbackend.New(context.Background(), opensearchbackend.Config{URL: e.engine.URL, Index: alias, Locales: platformsearch.IndexLocales})
		if err != nil {
			t.Fatalf("New(%s): %v", alias, err)
		}
		page, err := backend.SearchSeries(context.Background(), catalogsearch.SeriesRequest{Request: catalogsearch.Request{
			TenantID: e.tenantID, Surface: testSurface, Query: "Seed", Locale: e.locale, Limit: 10,
		}})
		if err != nil {
			t.Fatalf("search %s: %v", alias, err)
		}
		if !slices.Equal(page.IDs, []uuid.UUID{series.ID}) {
			t.Fatalf("search %s = %v, want %v", alias, page.IDs, series.ID)
		}
	}
}

// An install that served the one index from before the catalog was indexed
// per language keeps searching it, whatever the reader's locale, while the
// worker builds an index for each locale, which it does with nothing saved:
// the serving indices were built for other locales than it searches in. Once
// they are built the search reads the reader's, and the old index is left
// where it was.
func TestDBAnIndexFromBeforeLanguagesIsRebuiltPerLanguageWithoutASave(t *testing.T) {
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		e := newEnv(t, engine)
		ctx := context.Background()
		series := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET005", Title: "銀河鉄道の夜", Published: true})
		e.pg.SeedSeriesTranslation(t, e.tenantID, series.ID, "en", "Night on the Galactic Railroad", "")
		alias := e.alias(t)

		// The row and the index as the release before this one left them.
		saved := e.save(t, e.saved(alias))
		legacy, err := opensearchbackend.New(ctx, opensearchbackend.Config{URL: e.engine.URL, Index: alias})
		if err != nil {
			t.Fatalf("New: %v", err)
		}
		if _, _, err := catalogindex.SyncTenant(ctx, e.pg.OpenContentStatsDB(t), legacy, e.tenantID); err != nil {
			t.Fatalf("SyncTenant: %v", err)
		}
		if _, err := e.client(t).Indices.Refresh(ctx, &opensearchapi.IndicesRefreshReq{Indices: []string{alias}}); err != nil {
			t.Fatalf("refresh: %v", err)
		}
		if _, err := e.pg.DB.ExecContext(ctx,
			`UPDATE platform_search_config SET serving_revision = revision, serving_engine = engine, serving_url = url, serving_index_alias = index_alias, serving_locales = NULL, serving_since = now()`,
		); err != nil {
			t.Fatalf("serve the single index: %v", err)
		}

		if stored := e.stored(t); stored.State != platformsearch.Building || stored.Serving.Revision != saved.Revision || len(stored.Serving.Locales) != 0 {
			t.Fatalf("stored = %+v, want a build due on the revision the search answers from", stored)
		}
		// The single index carries the tenant's default locale for everyone.
		for _, code := range []string{"ja", "en"} {
			if got := e.searchSeriesIn(t, code, "銀河鉄道"); !slices.Equal(got, []uuid.UUID{series.ID}) {
				t.Fatalf("search in %s before the build = %v, want %v from the single index", code, got, series.ID)
			}
		}

		// While the build is due, a write reaches the aliases of every locale
		// as well, so a worker that reads the row only after the build moved
		// the search does not leave its writes out of them.
		outbox := e.pg.OpenOutboxDB(t)
		indexer := platformsearch.Indexer{
			DB:       outbox,
			Resolver: platformsearch.NewResolver(platformsearch.ResolverConfig{Queries: dbmodels.New(outbox), Secrets: e.secrets, Interval: -1}),
		}
		if searched, err := indexer.Sync(ctx, e.tenantID, string(opensearchbackend.KindSeries), series.ID); err != nil || !searched {
			t.Fatalf("Sync = (%v, %v), want a write the search answers from", searched, err)
		}
		if _, err := e.client(t).Indices.Refresh(ctx, &opensearchapi.IndicesRefreshReq{Indices: []string{alias + "-*"}}); err != nil {
			t.Fatalf("refresh: %v", err)
		}
		perLocale, err := opensearchbackend.Open(opensearchbackend.Config{URL: e.engine.URL, Index: alias, Locales: platformsearch.IndexLocales})
		if err != nil {
			t.Fatalf("Open: %v", err)
		}
		page, err := perLocale.SearchSeries(ctx, catalogsearch.SeriesRequest{Request: catalogsearch.Request{TenantID: e.tenantID, Surface: testSurface, Query: "galactic", Locale: "en", Limit: 10}})
		if err != nil || !slices.Equal(page.IDs, []uuid.UUID{series.ID}) {
			t.Fatalf("search in en behind the alias of en while the build is due = (%v, %v), want %v", page.IDs, err, series.ID)
		}

		result, err := e.build(t)
		if err != nil {
			t.Fatalf("Build: %v", err)
		}
		if !result.Built || !result.Serving || len(result.Indices) != len(platformsearch.IndexLocales) {
			t.Fatalf("Build = %+v, want an index for each of %v, served", result, platformsearch.IndexLocales)
		}
		if stored := e.stored(t); stored.State != platformsearch.Serving || !slices.Equal(stored.Serving.Locales, platformsearch.IndexLocales) {
			t.Fatalf("stored = %+v, want the search on an index for each locale", stored)
		}
		if got := e.searchSeriesIn(t, "en", "galactic"); !slices.Equal(got, []uuid.UUID{series.ID}) {
			t.Fatalf("search in en after the build = %v, want %v", got, series.ID)
		}
		if got := e.searchSeriesIn(t, "en", "銀河鉄道"); len(got) != 0 {
			t.Fatalf("search in en for the Japanese title after the build = %v, want nothing", got)
		}
		if result, err := e.build(t); err != nil || result.Built {
			t.Fatalf("Build with nothing due = (%+v, %v), want nothing built", result, err)
		}
		if _, err := e.client(t).Indices.Exists(ctx, &opensearchapi.IndicesExistsReq{Indices: []string{alias}}); err != nil {
			t.Fatalf("the single index is gone after the build: %v", err)
		}
	})
}

// The password is stored encrypted and kept, replaced, or cleared the way the
// mode says, and a credential that only changes how the engine the search
// already answers from is reached takes effect at once: it shares that index.
func TestDBSaveKeepsReplacesAndClearsThePassword(t *testing.T) {
	e := newEnv(t)
	db := e.pg.OpenPlatformDB(t)
	ctx := context.Background()
	save := func(p platformsearch.SaveParams) (dbmodels.PlatformSearchConfig, error) {
		return platformsearch.Save(ctx, db, slog.Default(), e.secrets, auditlog.SystemPlatformActor, p)
	}
	withUser := platformsearch.Settings{Engine: platformsearch.EngineOpenSearch, URL: "https://search.example.com", Index: "publira-catalog", Username: "publira"}

	if _, err := save(platformsearch.SaveParams{Settings: withUser, SecretMode: secretupdate.Unchanged}); fielderr.Field(err) != platformsearch.FieldPassword {
		t.Fatalf("save with a username and no password = %v, want the password refused", err)
	}
	zero := int64(0)
	saved, err := save(platformsearch.SaveParams{Settings: withUser, SecretMode: secretupdate.Replace, Password: "first-password", ExpectedRevision: &zero})
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	if saved.PasswordEncrypted.String == "first-password" {
		t.Fatal("the password was stored in the clear")
	}
	if plain, err := e.secrets.DecryptString(platformsearch.PasswordBinding, saved.PasswordEncrypted.String); err != nil || plain != "first-password" {
		t.Fatalf("stored password decrypts to (%q, %v)", plain, err)
	}

	if _, err := save(platformsearch.SaveParams{Settings: withUser, SecretMode: secretupdate.Replace, Password: "x", ExpectedRevision: &zero}); !errors.Is(err, platformsearch.ErrConflict) {
		t.Fatalf("save at a stale revision = %v, want ErrConflict", err)
	}

	// The same password sent again writes nothing.
	again, err := save(platformsearch.SaveParams{Settings: withUser, SecretMode: secretupdate.Replace, Password: "first-password"})
	if err != nil || again.Revision != saved.Revision {
		t.Fatalf("save of the same values = (revision %d, %v), want revision %d kept", again.Revision, err, saved.Revision)
	}

	renamed := withUser
	renamed.Username = "someone-else"
	if _, err := save(platformsearch.SaveParams{Settings: renamed, SecretMode: secretupdate.Unchanged}); !errors.Is(err, platformsearch.ErrUsernameChanged) {
		t.Fatalf("keeping the password under another username = %v, want ErrUsernameChanged", err)
	}

	// Make the saved engine the one the search answers from, as a build would.
	if _, err := dbmodels.New(e.pg.OpenContentStatsDB(t)).ServePlatformSearchConfig(ctx, dbmodels.ServePlatformSearchConfigParams{Revision: saved.Revision, Locales: platformsearch.IndexLocales, DefaultAnalysisVersion: opensearchbackend.DefaultAnalysisVersion}); err != nil {
		t.Fatalf("serve: %v", err)
	}
	rotated, err := save(platformsearch.SaveParams{Settings: withUser, SecretMode: secretupdate.Replace, Password: "second-password"})
	if err != nil {
		t.Fatalf("rotate the password: %v", err)
	}
	if rotated.ServingRevision != rotated.Revision || rotated.ServingPasswordEncrypted != rotated.PasswordEncrypted {
		t.Fatalf("rotated = serving revision %d of %d, want the new password served at once", rotated.ServingRevision, rotated.Revision)
	}

	anonymous := withUser
	anonymous.Username = ""
	cleared, err := save(platformsearch.SaveParams{Settings: anonymous})
	if err != nil {
		t.Fatalf("save without credentials: %v", err)
	}
	if cleared.Username.Valid || cleared.PasswordEncrypted.Valid {
		t.Fatalf("saved = %+v, want the credential cleared", cleared)
	}
}

// The stored password is kept only for the URL and the username it was saved
// with: a save that moves the engine and states no password is refused on the
// password before the analysis it changes is checked against the new URL, so
// nothing connects there, and the row is left as it was.
func TestDBASaveThatMovesTheEngineKeepsTheStoredPassword(t *testing.T) {
	e := newEnv(t)
	db := e.pg.OpenPlatformDB(t)
	ctx := context.Background()
	save := func(p platformsearch.SaveParams) (dbmodels.PlatformSearchConfig, error) {
		return platformsearch.Save(ctx, db, slog.Default(), e.secrets, auditlog.SystemPlatformActor, p)
	}
	withUser := platformsearch.Settings{Engine: platformsearch.EngineOpenSearch, URL: "https://search.example.com", Index: "publira-catalog", Username: "publira"}
	saved, err := save(platformsearch.SaveParams{Settings: withUser, SecretMode: secretupdate.Replace, Password: "first-password"})
	if err != nil {
		t.Fatalf("save: %v", err)
	}

	var connections atomic.Int32
	elsewhere := httptest.NewUnstartedServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	elsewhere.Config.ConnState = func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			connections.Add(1)
		}
	}
	elsewhere.StartTLS()
	t.Cleanup(elsewhere.Close)
	moved := withUser
	moved.URL = elsewhere.URL

	for _, mode := range []secretupdate.Mode{secretupdate.Unspecified, secretupdate.Unchanged} {
		_, err := save(platformsearch.SaveParams{Settings: moved, SecretMode: mode, AnalysisMode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis})
		if !errors.Is(err, platformsearch.ErrURLChanged) || fielderr.Field(err) != platformsearch.FieldPassword {
			t.Fatalf("save of another URL, mode %d = %v on %q, want ErrURLChanged on password", mode, err, fielderr.Field(err))
		}
	}
	if got := connections.Load(); got != 0 {
		t.Fatalf("connections to the new URL = %d, want none", got)
	}
	row, _, err := platformsearch.Get(ctx, e.platform)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if row.Revision != saved.Revision || row.Url != saved.Url || row.PasswordEncrypted != saved.PasswordEncrypted {
		t.Fatalf("stored row = revision %d at %q, want revision %d at %q left alone", row.Revision, row.Url.String, saved.Revision, saved.Url.String)
	}
}

// The Platform Console and publiractl search test ask the same question: what
// the engine is and which plugins every node has. An engine that answers as
// another product than the one named fails the test.
func TestDBTheConnectionTestReportsTheEngineAndItsPlugins(t *testing.T) {
	products := map[string]string{
		"opensearch":    opensearchbackend.ProductOpenSearch,
		"elasticsearch": opensearchbackend.ProductElasticsearch,
	}
	others := map[string]platformsearch.Engine{
		"opensearch":    platformsearch.EngineElasticsearch,
		"elasticsearch": platformsearch.EngineOpenSearch,
	}
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		e := newEnv(t, engine)
		tester := platformsearch.Tester{Secrets: e.secrets, Recorder: auditlog.New(e.platform, slog.Default())}
		ctx := context.Background()

		result, err := tester.Test(ctx, e.platform, auditlog.SystemPlatformActor, platformsearch.TestParams{
			Settings: platformsearch.Settings{Engine: platformsearch.Engine(engine.Name), URL: engine.URL},
		})
		if err != nil {
			t.Fatalf("Test: %v", err)
		}
		if !result.Succeeded() || result.Product != products[engine.Name] || result.Version == "" || !result.PluginsListed {
			t.Fatalf("Test = %+v, want %s", result, products[engine.Name])
		}
		// The Elasticsearch node has no plugin installed, and passes the
		// test all the same: the default analysis needs none.
		languagePlugins := []string{"analysis-icu", "analysis-kuromoji", "analysis-nori", "analysis-smartcn"}
		for _, plugin := range languagePlugins {
			if slices.Contains(result.Plugins, plugin) != engine.LanguagePlugins {
				t.Fatalf("Test = %+v, want %s reported as installed: %t", result, plugin, engine.LanguagePlugins)
			}
		}
		if !engine.LanguagePlugins && len(result.Plugins) != 0 {
			t.Fatalf("Test = %+v, want no plugin on the official image", result)
		}

		result, err = tester.Test(ctx, e.platform, auditlog.SystemPlatformActor, platformsearch.TestParams{
			Settings: platformsearch.Settings{Engine: others[engine.Name], URL: engine.URL},
		})
		if err != nil {
			t.Fatalf("Test: %v", err)
		}
		if result.Reason != platformsearch.ReasonWrongProduct || result.Product != products[engine.Name] {
			t.Fatalf("Test naming %s = %+v, want %s", others[engine.Name], result, platformsearch.ReasonWrongProduct)
		}
	})
}

// A test of an engine that does not answer, or of sql, which connects to
// nothing, is reported as such, and every test that ran files its entry.
func TestDBTheConnectionTestReportsAnEngineThatDoesNotAnswer(t *testing.T) {
	e := newEnv(t)
	tester := platformsearch.Tester{Secrets: e.secrets, Recorder: auditlog.New(e.platform, slog.Default())}
	ctx := context.Background()

	result, err := tester.Test(ctx, e.platform, auditlog.SystemPlatformActor, platformsearch.TestParams{
		Settings: platformsearch.Settings{Engine: platformsearch.EngineOpenSearch, URL: e.engine.URL},
	})
	if err != nil || !result.Succeeded() {
		t.Fatalf("Test = (%+v, %v), want it to succeed", result, err)
	}
	result, err = tester.Test(ctx, e.platform, auditlog.SystemPlatformActor, platformsearch.TestParams{
		Settings: platformsearch.Settings{Engine: platformsearch.EngineOpenSearch, URL: "http://" + testutil.UnreachableAddr(t)},
	})
	if err != nil {
		t.Fatalf("Test: %v", err)
	}
	if result.Reason != platformsearch.ReasonUnreachable {
		t.Fatalf("Test of a closed port = %+v, want %s", result, platformsearch.ReasonUnreachable)
	}

	if _, err := tester.Test(ctx, e.platform, auditlog.SystemPlatformActor, platformsearch.TestParams{
		Settings: platformsearch.Settings{Engine: platformsearch.EngineSQL},
	}); fielderr.Field(err) != platformsearch.FieldEngine {
		t.Fatalf("Test of sql = %v, want the engine refused", err)
	}

	var outcomes []string
	rows, err := e.pg.DB.QueryContext(ctx, "SELECT outcome FROM platform_audit_logs WHERE action = 'platform_search_connection_tested' ORDER BY created_at")
	if err != nil {
		t.Fatalf("list audit entries: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	for rows.Next() {
		var outcome string
		if err := rows.Scan(&outcome); err != nil {
			t.Fatalf("scan: %v", err)
		}
		outcomes = append(outcomes, outcome)
	}
	if !slices.Equal(outcomes, []string{"success", "failure"}) {
		t.Fatalf("audit outcomes = %v, want one entry per test that ran", outcomes)
	}
}

// koreanAnalysis is a definition built on analysis-nori, which splits 「별을」
// into the noun and its particle where the default keeps it one token.
const koreanAnalysis = `{
  "analyzer": {
    "written_form": {"type": "custom", "tokenizer": "nori_tokenizer", "filter": ["nori_part_of_speech", "lowercase"]},
    "alternate_form": {"type": "custom", "tokenizer": "nori_tokenizer", "filter": ["nori_part_of_speech", "lowercase"]}
  },
  "normalizer": {"exact_match": {"type": "custom", "filter": ["lowercase"]}}
}`

func (e *env) saveParams(t *testing.T, p platformsearch.SaveParams) (dbmodels.PlatformSearchConfig, error) {
	t.Helper()
	return platformsearch.Save(context.Background(), e.pg.OpenPlatformDB(t), slog.Default(), e.secrets, auditlog.SystemPlatformActor, p)
}

// A saved analysis is built into a new index behind the alias the search
// already answers from, and the storefront answers from the index it has until
// that one holds the catalog.
func TestDBAChangedAnalysisIsRebuiltBeforeTheSearchMovesOntoIt(t *testing.T) {
	e := newEnv(t)
	series := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET004", Title: "별을 쫓는 아이", Published: true})
	alias := e.alias(t)
	e.save(t, e.saved(alias))
	if _, err := e.build(t); err != nil {
		t.Fatalf("Build: %v", err)
	}
	if got := e.searchSeries(t, "별"); len(got) != 0 {
		t.Fatalf("search on the default analysis = %v, want nothing", got)
	}

	saved, err := e.saveParams(t, platformsearch.SaveParams{Settings: e.saved(alias), AnalysisMode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis})
	if err != nil {
		t.Fatalf("Save the Korean analysis: %v", err)
	}
	stored := platformsearch.FromConfig(saved)
	if stored.State != platformsearch.Building || stored.Analysis == "" || stored.Serving.Analysis != "" {
		t.Fatalf("saved = %+v, want a build due and the search still on the default analysis", stored)
	}
	if got := e.searchSeries(t, "별"); len(got) != 0 {
		t.Fatalf("search while the build is due = %v, want the previous index's answer", got)
	}

	result, err := e.build(t)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if !result.Built || !result.Serving || result.Alias != alias {
		t.Fatalf("Build = %+v, want the index rebuilt behind %s and served", result, alias)
	}
	if stored := e.stored(t); stored.State != platformsearch.Serving || stored.Serving.Analysis != stored.Analysis {
		t.Fatalf("stored = %+v, want the search on the Korean analysis", stored)
	}
	if got := e.searchSeries(t, "별"); !slices.Equal(got, []uuid.UUID{series.ID}) {
		t.Fatalf("search after the build = %v, want %v", got, series.ID)
	}

	// A save that says nothing about the analysis keeps it, and changes
	// nothing.
	if kept := e.save(t, e.saved(alias)); kept.Revision != saved.Revision || kept.Analysis != saved.Analysis {
		t.Fatalf("save without the analysis = revision %d, analysis %q, want revision %d kept", kept.Revision, kept.Analysis.String, saved.Revision)
	}

	// Going back to the default is another analysis again.
	back, err := e.saveParams(t, platformsearch.SaveParams{Settings: e.saved(alias), AnalysisMode: platformsearch.AnalysisDefault})
	if err != nil {
		t.Fatalf("Save the default analysis: %v", err)
	}
	if stored := platformsearch.FromConfig(back); stored.State != platformsearch.Building || stored.Analysis != "" {
		t.Fatalf("saved = %+v, want a build due on the default analysis", stored)
	}
}

// A definition the engine refuses, or one that leaves a role undefined, is
// refused on save, and the stored row is left as it was.
func TestDBAnAnalysisTheEngineRefusesIsNotSaved(t *testing.T) {
	e := newEnv(t)
	alias := e.alias(t)
	saved := e.save(t, e.saved(alias))

	for name, test := range map[string]struct {
		analysis string
		reason   string
	}{
		"an unknown tokenizer": {
			analysis: `{"analyzer":{"written_form":{"type":"custom","tokenizer":"no_such_tokenizer"},"alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`,
			reason:   "no_such_tokenizer",
		},
		"a missing role": {
			analysis: `{"analyzer":{"written_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`,
			reason:   opensearchbackend.AnalyzerAlternateForm,
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := e.saveParams(t, platformsearch.SaveParams{Settings: e.saved(alias), AnalysisMode: platformsearch.AnalysisReplace, Analysis: test.analysis})
			if fielderr.Field(err) != platformsearch.FieldAnalysis || !strings.Contains(err.Error(), test.reason) {
				t.Fatalf("Save = %v, want the analysis refused naming %s", err, test.reason)
			}
			if stored := e.stored(t); stored.Revision != saved.Revision || stored.Analysis != "" {
				t.Fatalf("stored = %+v, want revision %d with the default analysis", stored, saved.Revision)
			}
		})
	}

	// An engine that does not answer cannot say, and nothing is saved.
	unreachable := openSearch("http://"+testutil.UnreachableAddr(t), alias)
	if _, err := e.saveParams(t, platformsearch.SaveParams{Settings: unreachable, AnalysisMode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis}); !errors.Is(err, platformsearch.ErrAnalysisUnchecked) {
		t.Fatalf("Save on an engine that does not answer = %v, want ErrAnalysisUnchecked", err)
	}
	if stored := e.stored(t); stored.Revision != saved.Revision {
		t.Fatalf("stored = %+v, want revision %d", stored, saved.Revision)
	}

	if _, err := e.saveParams(t, platformsearch.SaveParams{Settings: platformsearch.Settings{Engine: platformsearch.EngineSQL}, AnalysisMode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis}); fielderr.Field(err) != platformsearch.FieldAnalysis {
		t.Fatalf("Save of an analysis on sql = %v, want the analysis refused", err)
	}
}

// heldEngine is a stand-in engine that answers no analysis check until it is
// released.
type heldEngine struct {
	url string
	// asked receives once for every check that starts waiting.
	asked   chan struct{}
	release func()
}

func newHeldEngine(t *testing.T) heldEngine {
	t.Helper()
	asked := make(chan struct{}, 1)
	released := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut {
			asked <- struct{}{}
			<-released
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"acknowledged":true}`))
	}))
	t.Cleanup(server.Close)
	release := sync.OnceFunc(func() { close(released) })
	t.Cleanup(release)
	return heldEngine{url: server.URL, asked: asked, release: release}
}

type saveOutcome struct {
	row dbmodels.PlatformSearchConfig
	err error
}

// startHeldSave saves p on db, and returns once the engine has been asked
// about its analysis and has not answered.
func startHeldSave(ctx context.Context, t *testing.T, db *sql.DB, engine heldEngine, p platformsearch.SaveParams) <-chan saveOutcome {
	t.Helper()
	done := make(chan saveOutcome, 1)
	go func() {
		row, err := platformsearch.Save(ctx, db, slog.Default(), nil, auditlog.SystemPlatformActor, p)
		done <- saveOutcome{row: row, err: err}
	}()
	select {
	case <-engine.asked:
	case outcome := <-done:
		t.Fatalf("Save = (revision %d, %v) before the engine was asked about the analysis", outcome.row.Revision, outcome.err)
	case <-ctx.Done():
		t.Fatalf("the engine was never asked about the analysis: %v", ctx.Err())
	}
	return done
}

// While the engine is asked about an analysis, a save holds neither the row,
// which the worker records its builds on, nor a connection of its pool. What
// the worker records meanwhile does not move the revision, so the save goes
// through once the engine answers.
func TestDBASaveWaitingOnTheEngineBlocksNoOtherWrite(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	engine := newHeldEngine(t)
	db := pg.OpenPlatformDB(t)
	db.SetMaxOpenConns(1)
	settings := openSearch(engine.url, "publira-catalog")
	saved, err := platformsearch.Save(ctx, db, slog.Default(), nil, auditlog.SystemPlatformActor, platformsearch.SaveParams{Settings: settings})
	if err != nil {
		t.Fatalf("Save: %v", err)
	}

	done := startHeldSave(ctx, t, db, engine, platformsearch.SaveParams{
		Settings: settings, AnalysisMode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis, ExpectedRevision: &saved.Revision,
	})

	writeCtx, cancelWrite := context.WithTimeout(ctx, 5*time.Second)
	defer cancelWrite()
	if rows, err := dbmodels.New(pg.OpenContentStatsDB(t)).RecordPlatformSearchBuildFailure(writeCtx, dbmodels.RecordPlatformSearchBuildFailureParams{
		BuildError: "refused", Revision: saved.Revision,
	}); err != nil || rows != 1 {
		t.Fatalf("record a build failure while the engine is asked = (%d, %v), want the row written", rows, err)
	}
	if _, _, err := platformsearch.Get(writeCtx, dbmodels.New(db)); err != nil {
		t.Fatalf("read on the save's pool of one connection while the engine is asked: %v", err)
	}

	engine.release()
	outcome := <-done
	if outcome.err != nil || outcome.row.Revision != saved.Revision+1 || !outcome.row.Analysis.Valid {
		t.Fatalf("Save once the engine answered = (%+v, %v), want the analysis saved at revision %d", outcome.row, outcome.err, saved.Revision+1)
	}
}

// The engine's answer is about the row the save read, so a save whose row
// another one wrote meanwhile is refused, whether or not it named a revision,
// and the other one stays.
func TestDBASaveIsRefusedWhenTheRowMovesWhileTheEngineIsAsked(t *testing.T) {
	for name, test := range map[string]struct {
		savedBefore bool
		expected    func(revision int64) *int64
	}{
		"at a stated revision":        {savedBefore: true, expected: func(revision int64) *int64 { return &revision }},
		"over whatever is stored":     {savedBefore: true, expected: func(int64) *int64 { return nil }},
		"before anything was saved":   {expected: func(revision int64) *int64 { return &revision }},
		"first, at no stated version": {expected: func(int64) *int64 { return nil }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			pg := testutil.StartIsolatedPostgres(t)
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			engine := newHeldEngine(t)
			db := pg.OpenPlatformDB(t)
			save := func(alias string) dbmodels.PlatformSearchConfig {
				t.Helper()
				row, err := platformsearch.Save(ctx, db, slog.Default(), nil, auditlog.SystemPlatformActor, platformsearch.SaveParams{Settings: openSearch(engine.url, alias)})
				if err != nil {
					t.Fatalf("Save on %s: %v", alias, err)
				}
				return row
			}
			var revision int64
			if test.savedBefore {
				revision = save("publira-catalog").Revision
			}

			done := startHeldSave(ctx, t, db, engine, platformsearch.SaveParams{
				Settings: openSearch(engine.url, "publira-catalog"), AnalysisMode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis, ExpectedRevision: test.expected(revision),
			})
			other := save("publira-other")
			engine.release()

			if outcome := <-done; !errors.Is(outcome.err, platformsearch.ErrConflict) {
				t.Fatalf("Save over a row that moved = (revision %d, %v), want ErrConflict", outcome.row.Revision, outcome.err)
			}
			row, _, err := platformsearch.Get(ctx, dbmodels.New(db))
			if err != nil {
				t.Fatalf("Get: %v", err)
			}
			if row.Revision != other.Revision || row.IndexAlias != other.IndexAlias || row.Analysis.Valid {
				t.Fatalf("stored = revision %d on %q, want the other save's revision %d on %q", row.Revision, row.IndexAlias.String, other.Revision, other.IndexAlias.String)
			}
		})
	}
}

// aliasIndices are the indices each language's alias behind alias names.
func (e *env) aliasIndices(t *testing.T, alias string) map[string][]string {
	t.Helper()
	indices := map[string][]string{}
	for _, locale := range platformsearch.IndexLocales {
		name := opensearchbackend.LocaleAlias(alias, locale)
		resp, err := e.client(t).Indices.GetAlias(context.Background(), &opensearchapi.IndicesGetAliasReq{Name: []string{name}})
		if err != nil {
			t.Fatalf("look up alias %s: %v", name, err)
		}
		indices[locale] = slices.Sorted(maps.Keys(resp.Entries))
	}
	return indices
}

// A definition saved for one language builds that language's index from it,
// and every other language's from the shared one. The build that follows the
// save rebuilds that index alone, and the search moves onto it once it holds
// the catalog.
func TestDBALanguagesAnalysisRebuildsThatLanguagesIndexAlone(t *testing.T) {
	e := newEnv(t)
	series := e.pg.SeedSeries(t, e.tenantID, testutil.SeriesSeed{PublicID: "SEARCHSET005", Title: "별을 쫓는 아이", Published: true})
	alias := e.alias(t)
	e.save(t, e.saved(alias))
	if _, err := e.build(t); err != nil {
		t.Fatalf("Build: %v", err)
	}
	before := e.aliasIndices(t, alias)

	saved, err := e.saveParams(t, platformsearch.SaveParams{
		Settings:       e.saved(alias),
		LocaleAnalyses: []platformsearch.LocaleAnalysisUpdate{{Locale: "en", Mode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis}},
	})
	if err != nil {
		t.Fatalf("Save the Korean analysis for en: %v", err)
	}
	if stored := platformsearch.FromConfig(saved); stored.State != platformsearch.Building || stored.Analysis != "" || stored.LocaleAnalyses["en"] == "" || len(stored.Serving.LocaleAnalyses) != 0 {
		t.Fatalf("saved = %+v, want en's own analysis saved and a build due", stored)
	}
	if got := e.searchSeriesIn(t, "en", "별"); len(got) != 0 {
		t.Fatalf("search in en while the build is due = %v, want the previous index's answer", got)
	}

	result, err := e.build(t)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if !result.Serving || len(result.Indices) != 1 || !strings.HasPrefix(result.Indices[0], opensearchbackend.LocaleAlias(alias, "en")+"-") {
		t.Fatalf("Build = %+v, want en's index rebuilt alone and served", result)
	}
	after := e.aliasIndices(t, alias)
	for _, locale := range platformsearch.IndexLocales {
		if rebuilt := !slices.Equal(after[locale], before[locale]); rebuilt != (locale == "en") {
			t.Fatalf("alias of %s names %v after the build, %v before; want only en's rebuilt", locale, after[locale], before[locale])
		}
	}
	if stored := e.stored(t); stored.State != platformsearch.Serving || stored.Serving.LocaleAnalyses["en"] != stored.LocaleAnalyses["en"] {
		t.Fatalf("stored = %+v, want the search on en's own analysis", stored)
	}
	if got := e.searchSeriesIn(t, "en", "별"); !slices.Equal(got, []uuid.UUID{series.ID}) {
		t.Fatalf("search in en after the build = %v, want %v", got, series.ID)
	}
	if got := e.searchSeriesIn(t, "ja", "별"); len(got) != 0 {
		t.Fatalf("search in ja after the build = %v, want nothing from the shared default analysis", got)
	}

	// A save that names no language keeps its analysis and changes nothing.
	if kept := e.save(t, e.saved(alias)); kept.Revision != saved.Revision || kept.LocaleAnalyses != saved.LocaleAnalyses {
		t.Fatalf("save without a language = revision %d, analyses %q, want revision %d kept", kept.Revision, kept.LocaleAnalyses.String, saved.Revision)
	}

	// A shared analysis that is what en's own is leaves en's index as it is
	// and rebuilds every other language's.
	shared, err := e.saveParams(t, platformsearch.SaveParams{
		Settings:       e.saved(alias),
		AnalysisMode:   platformsearch.AnalysisReplace,
		Analysis:       koreanAnalysis,
		LocaleAnalyses: []platformsearch.LocaleAnalysisUpdate{{Locale: "en", Mode: platformsearch.AnalysisDefault}},
	})
	if err != nil {
		t.Fatalf("Save the Korean analysis for every language: %v", err)
	}
	if stored := platformsearch.FromConfig(shared); stored.State != platformsearch.Building || len(stored.LocaleAnalyses) != 0 {
		t.Fatalf("saved = %+v, want no language's own analysis and a build due", stored)
	}
	result, err = e.build(t)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if len(result.Indices) != len(platformsearch.IndexLocales)-1 || slices.ContainsFunc(result.Indices, func(index string) bool {
		return strings.HasPrefix(index, opensearchbackend.LocaleAlias(alias, "en")+"-")
	}) {
		t.Fatalf("Build = %+v, want every index but en's rebuilt", result)
	}
	if got := e.searchSeriesIn(t, "ja", "별"); !slices.Equal(got, []uuid.UUID{series.ID}) {
		t.Fatalf("search in ja after the build = %v, want %v", got, series.ID)
	}
}

// A definition of one language that the engine refuses is refused with the
// engine's reason on the change that gave it, naming its language, and nothing
// is saved.
func TestDBALanguagesAnalysisTheEngineRefusesIsNotSaved(t *testing.T) {
	e := newEnv(t)
	alias := e.alias(t)
	saved := e.save(t, e.saved(alias))

	refused := `{"analyzer":{"written_form":{"type":"custom","tokenizer":"no_such_tokenizer"},"alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`
	_, err := e.saveParams(t, platformsearch.SaveParams{
		Settings: e.saved(alias),
		LocaleAnalyses: []platformsearch.LocaleAnalysisUpdate{
			{Locale: "ja", Mode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis},
			{Locale: "en", Mode: platformsearch.AnalysisReplace, Analysis: refused},
		},
	})
	var localeErr *platformsearch.LocaleError
	if fielderr.Field(err) != platformsearch.LocaleAnalysisField(1, "analysis") || !errors.As(err, &localeErr) || localeErr.Locale != "en" || !strings.Contains(err.Error(), "no_such_tokenizer") {
		t.Fatalf("Save = %v, want en's analysis refused with the engine's reason", err)
	}
	if stored := e.stored(t); stored.Revision != saved.Revision || len(stored.LocaleAnalyses) != 0 {
		t.Fatalf("stored = %+v, want revision %d with no language's own analysis", stored, saved.Revision)
	}

	for name, test := range map[string]struct {
		settings platformsearch.Settings
		updates  []platformsearch.LocaleAnalysisUpdate
		field    string
	}{
		"a language with no index": {
			settings: e.saved(alias),
			updates:  []platformsearch.LocaleAnalysisUpdate{{Locale: "fr", Mode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis}},
			field:    platformsearch.LocaleAnalysisField(0, "locale"),
		},
		"a language named twice": {
			settings: e.saved(alias),
			updates: []platformsearch.LocaleAnalysisUpdate{
				{Locale: "en", Mode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis},
				{Locale: "en", Mode: platformsearch.AnalysisDefault},
			},
			field: platformsearch.LocaleAnalysisField(1, "locale"),
		},
		"a definition missing a role": {
			settings: e.saved(alias),
			updates:  []platformsearch.LocaleAnalysisUpdate{{Locale: "ko", Mode: platformsearch.AnalysisReplace, Analysis: `{"analyzer":{"written_form":{"type":"standard"}}}`}},
			field:    platformsearch.LocaleAnalysisField(0, "analysis"),
		},
		"a definition on sql": {
			settings: platformsearch.Settings{Engine: platformsearch.EngineSQL},
			updates:  []platformsearch.LocaleAnalysisUpdate{{Locale: "en", Mode: platformsearch.AnalysisReplace, Analysis: koreanAnalysis}},
			field:    platformsearch.LocaleAnalysisField(0, "analysis"),
		},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := e.saveParams(t, platformsearch.SaveParams{Settings: test.settings, LocaleAnalyses: test.updates}); fielderr.Field(err) != test.field {
				t.Fatalf("Save = %v (on %q), want it refused on %s", err, fielderr.Field(err), test.field)
			}
		})
	}
}

// A tenant's documents are not deleted while a build runs, because the build
// may already have copied them into indices it is about to swap into the
// search: the eraser answers ErrBuildRunning and waits for the next pass. It
// works on one connection, the one a pass leaves it on the smallest pool.
func TestDBTheTenantEraserWaitsForABuildToComplete(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	db := pg.OpenContentStatsDB(t)
	one := pg.OpenContentStatsDB(t)
	one.SetMaxOpenConns(1)
	eraser := platformsearch.TenantEraser{DB: one}

	build, err := db.Conn(ctx)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer build.Close() //nolint:errcheck
	if _, err := build.ExecContext(ctx, "SELECT pg_advisory_lock(hashtextextended('platform_search_build', 0))"); err != nil {
		t.Fatalf("take the build lock: %v", err)
	}
	if err := eraser.EraseTenant(ctx, uuid.New()); !errors.Is(err, platformsearch.ErrBuildRunning) {
		t.Fatalf("EraseTenant during a build = %v, want ErrBuildRunning", err)
	}

	if _, err := build.ExecContext(ctx, "SELECT pg_advisory_unlock(hashtextextended('platform_search_build', 0))"); err != nil {
		t.Fatalf("release the build lock: %v", err)
	}
	if err := eraser.EraseTenant(ctx, uuid.New()); err != nil {
		t.Fatalf("EraseTenant once the build is done: %v", err)
	}
}
