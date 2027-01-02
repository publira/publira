package opensearchbackend

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/opensearch-project/opensearch-go/v5"
	"github.com/opensearch-project/opensearch-go/v5/opensearchapi"

	"github.com/publira/publira/server/internal/catalogsearch"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/publishedseries"
	"github.com/publira/publira/server/internal/testutil"
)

const testSurface = "web"

// newTestBackend connects to the engine's shared node with an index of the
// test's own, created through New the way a starting process creates it, with
// the analysis given or the default.
func newTestBackend(t *testing.T, engine testutil.SearchEngine, analysis ...string) *Backend {
	t.Helper()
	ctx := context.Background()
	cfg := Config{URL: engine.URL, Index: "catalog-test-" + uuid.NewString()}
	if len(analysis) > 0 {
		canonical, err := ParseAnalysis([]byte(analysis[0]))
		if err != nil {
			t.Fatalf("ParseAnalysis: %v", err)
		}
		cfg.Analysis = canonical
	}
	backend, err := New(ctx, cfg)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { deleteIndices(backend) })
	return backend
}

// deleteIndices deletes every index the test's alias has named. The alias
// itself cannot be deleted by name, and a rebuild leaves its index behind it.
func deleteIndices(backend *Backend) {
	ctx := context.Background()
	resp, err := backend.client.Indices.Get(ctx, &opensearchapi.IndicesGetReq{Indices: []string{backend.index + "*"}})
	if err != nil || resp.Entries == nil {
		return
	}
	indices := slices.Collect(maps.Keys(resp.Entries))
	if len(indices) > 0 {
		_, _ = backend.client.Indices.Delete(ctx, &opensearchapi.IndicesDeleteReq{Indices: indices})
	}
}

// put indexes docs and refreshes the index, so the next search sees them.
func put(t *testing.T, backend *Backend, docs ...Document) {
	t.Helper()
	ctx := context.Background()
	for _, doc := range docs {
		if err := backend.Put(ctx, doc); err != nil {
			t.Fatalf("Put %s: %v", doc.ID, err)
		}
	}
	refresh(t, backend)
}

func refresh(t *testing.T, backend *Backend) {
	t.Helper()
	if _, err := backend.client.Indices.Refresh(context.Background(), &opensearchapi.IndicesRefreshReq{Indices: []string{backend.index}}); err != nil {
		t.Fatalf("refresh: %v", err)
	}
}

func publishedSeries(tenantID uuid.UUID, title string) Document {
	return Document{
		Kind:        KindSeries,
		TenantID:    tenantID,
		ID:          uuid.Must(uuid.NewV7()),
		Title:       title,
		Surfaces:    []string{testSurface},
		PublishedAt: time.Now().Add(-time.Hour),
	}
}

func searchSeries(t *testing.T, backend *Backend, tenantID uuid.UUID, query string, limit int32, cursor pagination.Cursor) catalogsearch.Page {
	t.Helper()
	page, err := backend.SearchSeries(context.Background(), catalogsearch.SeriesRequest{Request: catalogsearch.Request{
		TenantID: tenantID,
		Surface:  testSurface,
		Query:    query,
		Limit:    limit,
		Cursor:   cursor,
	}})
	if err != nil {
		t.Fatalf("SearchSeries(%q): %v", query, err)
	}
	return page
}

func decodeToken(t *testing.T, token string) pagination.Cursor {
	t.Helper()
	if token == "" {
		t.Fatal("token is empty")
	}
	cursor, err := pagination.Decode(token)
	if err != nil {
		t.Fatalf("decode token: %v", err)
	}
	return cursor
}

func assertIDs(t *testing.T, query string, got []uuid.UUID, want ...uuid.UUID) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Fatalf("search %q = %v, want %v", query, got, want)
	}
}

// The default needs no plugin, and splits a title written in Han, kana, or
// Hangul into pairs of characters, so a part of the title finds it. Width and
// case make no difference.
func TestTheDefaultFindsATitleByAPartOfIt(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		night := publishedSeries(tenantID, "銀河鉄道の夜")
		robot := publishedSeries(tenantID, "ガンダム")
		song := publishedSeries(tenantID, "바다의 노래")
		earth := publishedSeries(tenantID, "流浪地球的故事")
		garden := publishedSeries(tenantID, "ＳＥＥＤ Ｇａｒｄｅｎ")
		put(t, backend, night, robot, song, earth, garden)

		for query, want := range map[string]uuid.UUID{
			"鉄道":     night.ID,
			"銀河鉄道の夜": night.ID,
			"ｶﾞﾝﾀﾞﾑ": robot.ID,
			"바다":     song.ID,
			"地球":     earth.ID,
			"seed":   garden.ID,
		} {
			assertIDs(t, query, searchSeries(t, backend, tenantID, query, 10, pagination.Cursor{}).IDs, want)
		}
		assertIDs(t, "鉄橋", searchSeries(t, backend, tenantID, "鉄橋", 10, pagination.Cursor{}).IDs)
	})
}

// A definition built on analysis-kuromoji matches a kana query to a title or a
// name written in kanji by the reading the dictionary gives it, in hiragana or
// katakana.
func TestAJapaneseDefinitionMatchesAKanjiTitleByItsReading(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngineWithLanguagePlugins(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine, japaneseAnalysis)
		tenantID := uuid.Must(uuid.NewV7())

		night := publishedSeries(tenantID, "銀河鉄道の夜")
		cat := publishedSeries(tenantID, "吾輩は猫である")
		other := publishedSeries(tenantID, "走れメロス")
		creator := Document{Kind: KindCreator, TenantID: tenantID, ID: uuid.Must(uuid.NewV7()), Name: "宮沢賢治", Surfaces: []string{testSurface}, PublishedAt: time.Now().Add(-time.Hour)}
		night.CreatorNames = []string{creator.Name}
		put(t, backend, night, cat, other, creator)

		for query, want := range map[string]uuid.UUID{
			"ぎんがてつどう": night.ID,
			"ギンガテツドウ": night.ID,
			"銀河鉄道":    night.ID,
			"わがはいはねこ": cat.ID,
			"みやざわ":    night.ID,
		} {
			assertIDs(t, query, searchSeries(t, backend, tenantID, query, 10, pagination.Cursor{}).IDs, want)
		}

		creators, err := backend.SearchCreators(context.Background(), catalogsearch.Request{TenantID: tenantID, Surface: testSurface, Query: "みやざわ", Limit: 10})
		if err != nil {
			t.Fatalf("SearchCreators: %v", err)
		}
		assertIDs(t, "みやざわ", creators.IDs, creator.ID)
	})
}

func TestOneWrongCharacterMatchesLatinText(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		seed := publishedSeries(tenantID, "The Seed Garden")
		other := publishedSeries(tenantID, "Harbor Lights")
		put(t, backend, seed, other)

		for _, query := range []string{"seed", "Sead", "gardn", "SEED GARDEN"} {
			page := searchSeries(t, backend, tenantID, query, 10, pagination.Cursor{})
			assertIDs(t, query, page.IDs, seed.ID)
		}
		// Two edits are a different word.
		page := searchSeries(t, backend, tenantID, "sxxd", 10, pagination.Cursor{})
		assertIDs(t, "sxxd", page.IDs)
	})
}

func TestSearchFindsOnlyWhatTheTenantPublishedOnTheSurface(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		visible := publishedSeries(tenantID, "Seed Garden")
		otherTenant := publishedSeries(uuid.Must(uuid.NewV7()), "Seed Garden")
		otherSurface := publishedSeries(tenantID, "Seed Garden")
		otherSurface.Surfaces = []string{"app"}
		scheduled := publishedSeries(tenantID, "Seed Garden")
		scheduled.PublishedAt = time.Now().Add(time.Hour)
		unpublished := publishedSeries(tenantID, "Seed Garden")
		unpublished.Surfaces = nil
		unpublished.PublishedAt = time.Time{}
		put(t, backend, visible, otherTenant, otherSurface, scheduled, unpublished)

		page := searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{})
		assertIDs(t, "seed", page.IDs, visible.ID)

		if err := backend.Delete(context.Background(), KindSeries, tenantID, visible.ID, 0); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		// A row that has no document is already gone.
		if err := backend.Delete(context.Background(), KindSeries, tenantID, visible.ID, 0); err != nil {
			t.Fatalf("Delete of a missing document: %v", err)
		}
		refresh(t, backend)
		page = searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{})
		assertIDs(t, "seed", page.IDs)
	})
}

func TestSearchesCreatorsAndLabelsByName(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())
		published := time.Now().Add(-time.Hour)

		creator := Document{Kind: KindCreator, TenantID: tenantID, ID: uuid.Must(uuid.NewV7()), Name: "宮沢賢治", Surfaces: []string{testSurface}, PublishedAt: published}
		label := Document{Kind: KindLabel, TenantID: tenantID, ID: uuid.Must(uuid.NewV7()), Name: "Night Train Books", Surfaces: []string{testSurface}, PublishedAt: published}
		series := publishedSeries(tenantID, "Night Train")
		put(t, backend, creator, label, series)

		ctx := context.Background()
		creators, err := backend.SearchCreators(ctx, catalogsearch.Request{TenantID: tenantID, Surface: testSurface, Query: "宮沢", Limit: 10})
		if err != nil {
			t.Fatalf("SearchCreators: %v", err)
		}
		assertIDs(t, "宮沢", creators.IDs, creator.ID)

		labels, err := backend.SearchLabels(ctx, catalogsearch.Request{TenantID: tenantID, Surface: testSurface, Query: "nigt train", Limit: 10})
		if err != nil {
			t.Fatalf("SearchLabels: %v", err)
		}
		assertIDs(t, "nigt train", labels.IDs, label.ID)
	})
}

// A series is found by the name of a creator it credits, whole or in part, and
// ranks below one whose title carries the query.
func TestASeriesIsFoundByTheNamesOfItsCreators(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		credited := publishedSeries(tenantID, "Seed Garden")
		credited.CreatorNames = []string{"Ada Lindqvist", "宮沢賢治"}
		titled := publishedSeries(tenantID, "The Lindqvist Papers")
		titled.CreatorNames = []string{"Mio Harbor"}
		put(t, backend, credited, titled)

		for query, want := range map[string][]uuid.UUID{
			"ada lindqvist": {credited.ID},
			"Ada":           {credited.ID},
			"lindqvist":     {titled.ID, credited.ID},
			"宮沢賢治":          {credited.ID},
			"賢治":            {credited.ID},
			"harbor":        {titled.ID},
			"garden":        {credited.ID},
			"nobody":        nil,
		} {
			assertIDs(t, query, searchSeries(t, backend, tenantID, query, 10, pagination.Cursor{}).IDs, want...)
		}
	})
}

// An index an earlier release built has no field for the names, and its mapping
// is strict. A search of it still finds what it holds, and the first write that
// carries names adds the field rather than failing.
func TestAWriteAddsAFieldTheIndexWasBuiltWithout(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		ctx := context.Background()
		cfg := Config{URL: engine.URL, Index: "catalog-test-" + uuid.NewString()}
		backend, err := Open(cfg)
		if err != nil {
			t.Fatalf("Open: %v", err)
		}
		t.Cleanup(func() { deleteIndices(backend) })
		body, err := indexDefinition("", backend.index)
		if err != nil {
			t.Fatalf("indexDefinition: %v", err)
		}
		var definition map[string]any
		if err := json.Unmarshal(body, &definition); err != nil {
			t.Fatalf("decode the definition: %v", err)
		}
		delete(definition["mappings"].(map[string]any)["properties"].(map[string]any), "creator_names")
		if body, err = json.Marshal(definition); err != nil {
			t.Fatalf("encode the definition: %v", err)
		}
		if err := backend.createIndex(ctx, backend.index+initialIndexSuffix, body); err != nil {
			t.Fatalf("createIndex: %v", err)
		}
		tenantID := uuid.Must(uuid.NewV7())

		before := publishedSeries(tenantID, "Seed Harbor")
		put(t, backend, before)
		assertIDs(t, "harbor", searchSeries(t, backend, tenantID, "harbor", 10, pagination.Cursor{}).IDs, before.ID)

		credited := publishedSeries(tenantID, "Seed Garden")
		credited.CreatorNames = []string{"Ada Lindqvist"}
		put(t, backend, credited)
		assertIDs(t, "lindqvist", searchSeries(t, backend, tenantID, "lindqvist", 10, pagination.Cursor{}).IDs, credited.ID)
		assertIDs(t, "harbor", searchSeries(t, backend, tenantID, "harbor", 10, pagination.Cursor{}).IDs, before.ID)
	})
}

func TestPagesThroughHitsInBothDirections(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		docs := []Document{
			publishedSeries(tenantID, "Seed"),
			publishedSeries(tenantID, "Seed Garden"),
			publishedSeries(tenantID, "Seed Garden Stories"),
			publishedSeries(tenantID, "Seed Garden Stories Again"),
		}
		put(t, backend, docs...)

		first := searchSeries(t, backend, tenantID, "seed", 2, pagination.Cursor{})
		if len(first.IDs) != 2 || first.PreviousToken != "" || first.NextToken == "" {
			t.Fatalf("first page = %+v, want two hits and only a next token", first)
		}
		// The whole title typed as it is written ranks first.
		if first.IDs[0] != docs[0].ID {
			t.Fatalf("first hit = %s, want the exact title %s", first.IDs[0], docs[0].ID)
		}

		second := searchSeries(t, backend, tenantID, "Seed", 2, decodeToken(t, first.NextToken))
		if len(second.IDs) != 2 || second.NextToken != "" || second.PreviousToken == "" {
			t.Fatalf("second page = %+v, want two hits and only a previous token", second)
		}
		all := append(slices.Clone(first.IDs), second.IDs...)
		for _, doc := range docs {
			if !slices.Contains(all, doc.ID) {
				t.Fatalf("pages %v miss %s", all, doc.ID)
			}
		}

		back := searchSeries(t, backend, tenantID, "seed", 2, decodeToken(t, second.PreviousToken))
		assertIDs(t, "seed", back.IDs, first.IDs...)
		if back.PreviousToken != "" || back.NextToken == "" {
			t.Fatalf("page back = %+v, want only a next token", back)
		}

		if _, err := backend.SearchSeries(context.Background(), catalogsearch.SeriesRequest{Request: catalogsearch.Request{
			TenantID: tenantID, Surface: testSurface, Query: "garden", Limit: 2, Cursor: decodeToken(t, first.NextToken),
		}}); !errors.Is(err, catalogsearch.ErrTokenForAnotherQuery) {
			t.Fatalf("search with another query's token: error = %v, want %v", err, catalogsearch.ErrTokenForAnotherQuery)
		}
	})
}

func TestRecoveryTokenReturnsToTheBoundaryHit(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		kept := publishedSeries(tenantID, "Seed")
		removed := publishedSeries(tenantID, "Seed Garden")
		put(t, backend, kept, removed)

		first := searchSeries(t, backend, tenantID, "seed", 1, pagination.Cursor{})
		assertIDs(t, "seed", first.IDs, kept.ID)

		if err := backend.Delete(context.Background(), KindSeries, tenantID, removed.ID, 0); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		refresh(t, backend)

		empty := searchSeries(t, backend, tenantID, "seed", 1, decodeToken(t, first.NextToken))
		if len(empty.IDs) != 0 || empty.NextToken != "" {
			t.Fatalf("page past the last hit = %+v, want no hits and no next token", empty)
		}
		recovered := searchSeries(t, backend, tenantID, "seed", 1, decodeToken(t, empty.PreviousToken))
		assertIDs(t, "seed", recovered.IDs, kept.ID)

		// A recovery token whose boundary is gone too answers an empty page with
		// no tokens, so the reader falls back to the first page.
		if err := backend.Delete(context.Background(), KindSeries, tenantID, kept.ID, 0); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		refresh(t, backend)
		gone := searchSeries(t, backend, tenantID, "seed", 1, decodeToken(t, empty.PreviousToken))
		if len(gone.IDs) != 0 || gone.PreviousToken != "" || gone.NextToken != "" {
			t.Fatalf("recovery page with its boundary gone = %+v, want nothing", gone)
		}
	})
}

// A second process starting against an index the first one created leaves it
// as it is.
func TestEnsureIndexKeepsAnExistingIndex(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		seed := publishedSeries(tenantID, "Seed")
		put(t, backend, seed)
		if err := backend.EnsureIndex(context.Background()); err != nil {
			t.Fatalf("EnsureIndex on an existing index: %v", err)
		}
		page := searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{})
		assertIDs(t, "seed", page.IDs, seed.ID)
	})
}

// A first start puts the index behind the configured name as an alias, which
// is what a rebuild moves.
func TestEnsureIndexCreatesTheIndexBehindAnAlias(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)

		indices, err := backend.aliasIndices(context.Background(), backend.index)
		if err != nil {
			t.Fatalf("aliasIndices: %v", err)
		}
		if want := []string{backend.index + initialIndexSuffix}; !slices.Equal(indices, want) {
			t.Fatalf("alias %q names %v, want %v", backend.index, indices, want)
		}
	})
}

// A row read before another write carries the lower version, so writing it
// last leaves the later read in place, a delete included.
func TestAWriteOfALowerVersionLeavesTheDocumentAsItIs(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())
		ctx := context.Background()

		renamed := publishedSeries(tenantID, "Harbor Lights")
		renamed.Version = 20
		stale := renamed
		stale.Title = "Seed Garden"
		stale.Version = 10
		put(t, backend, renamed, stale)

		assertIDs(t, "harbor", searchSeries(t, backend, tenantID, "harbor", 10, pagination.Cursor{}).IDs, renamed.ID)
		assertIDs(t, "seed", searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{}).IDs)

		if err := backend.Delete(ctx, KindSeries, tenantID, renamed.ID, 15); err != nil {
			t.Fatalf("Delete of a lower version: %v", err)
		}
		refresh(t, backend)
		assertIDs(t, "harbor", searchSeries(t, backend, tenantID, "harbor", 10, pagination.Cursor{}).IDs, renamed.ID)

		// The engine forgets a deleted document's version once index.gc_deletes
		// has passed. With it at zero, only a delete that keeps its version as a
		// document can refuse the stale write that follows it.
		if _, err := backend.client.Indices.PutSettings(ctx, &opensearchapi.IndicesPutSettingsReq{
			Indices:    []string{backend.index},
			BodyReader: strings.NewReader(`{"index":{"gc_deletes":"0s"}}`),
		}); err != nil {
			t.Fatalf("set gc_deletes: %v", err)
		}
		if err := backend.Delete(ctx, KindSeries, tenantID, renamed.ID, 30); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		refresh(t, backend)
		put(t, backend, stale)
		assertIDs(t, "seed", searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{}).IDs)
	})
}

func TestRebuildMovesTheAliasOntoTheNewIndex(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())
		ctx := context.Background()

		old := publishedSeries(tenantID, "Seed Garden")
		put(t, backend, old)

		rebuild, err := backend.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		rebuilt := publishedSeries(tenantID, "Seed Harbor")
		if err := rebuild.PutAll(ctx, []Document{rebuilt}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		// Until the swap, searches answer from the index the alias names.
		assertIDs(t, "seed", searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{}).IDs, old.ID)

		if err := rebuild.Swap(ctx); err != nil {
			t.Fatalf("Swap: %v", err)
		}
		assertIDs(t, "seed", searchSeries(t, backend, tenantID, "seed", 10, pagination.Cursor{}).IDs, rebuilt.ID)
		indices, err := backend.aliasIndices(ctx, backend.index)
		if err != nil {
			t.Fatalf("aliasIndices: %v", err)
		}
		if want := rebuild.Indices(); !slices.Equal(indices, want) {
			t.Fatalf("alias names %v after the swap, want %v", indices, want)
		}
		if exists, err := backend.nameExists(ctx, backend.index+initialIndexSuffix); err != nil || exists {
			t.Fatalf("the index the alias named before exists = %v (%v), want it deleted", exists, err)
		}
	})
}

func TestAbortedRebuildLeavesTheAliasWhereItWas(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		ctx := context.Background()

		rebuild, err := backend.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		if err := rebuild.Abort(ctx); err != nil {
			t.Fatalf("Abort: %v", err)
		}
		if exists, err := backend.nameExists(ctx, rebuild.Indices()[0]); err != nil || exists {
			t.Fatalf("aborted index exists = %v (%v), want it deleted", exists, err)
		}
		indices, err := backend.aliasIndices(ctx, backend.index)
		if err != nil {
			t.Fatalf("aliasIndices: %v", err)
		}
		if want := []string{backend.index + initialIndexSuffix}; !slices.Equal(indices, want) {
			t.Fatalf("alias names %v, want %v", indices, want)
		}
	})
}

// An index created under the configured name itself, before that name was an
// alias, gives the name up to the alias in the same step.
func TestRebuildReplacesAnIndexThatHasTheAliasName(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		ctx := context.Background()
		client, err := opensearchapi.NewClient(opensearchapi.Config{Client: opensearch.Config{Addresses: []string{engine.URL}, DiscoverNodesOnStart: new(false)}})
		if err != nil {
			t.Fatalf("client: %v", err)
		}
		backend := &Backend{client: client, index: "catalog-test-" + uuid.NewString()}
		t.Cleanup(func() { deleteIndices(backend) })
		body, err := indexDefinition("", "")
		if err != nil {
			t.Fatal(err)
		}
		if err := backend.createIndex(ctx, backend.index, body); err != nil {
			t.Fatalf("create the index under the alias name: %v", err)
		}

		rebuild, err := backend.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		if err := rebuild.Swap(ctx); err != nil {
			t.Fatalf("Swap: %v", err)
		}
		indices, err := backend.aliasIndices(ctx, backend.index)
		if err != nil {
			t.Fatalf("aliasIndices: %v", err)
		}
		if want := rebuild.Indices(); !slices.Equal(indices, want) {
			t.Fatalf("alias names %v, want %v", indices, want)
		}
	})
}

func searchNarrowed(t *testing.T, backend *Backend, req catalogsearch.SeriesRequest) catalogsearch.Page {
	t.Helper()
	page, err := backend.SearchSeries(context.Background(), req)
	if err != nil {
		t.Fatalf("SearchSeries(%q, %s, %+v): %v", req.Query, req.Order.Name, req.Filter, err)
	}
	return page
}

func narrowed(tenantID uuid.UUID, order publishedseries.Order, filter publishedseries.Filter, limit int32, cursor pagination.Cursor) catalogsearch.SeriesRequest {
	return catalogsearch.SeriesRequest{
		Request: catalogsearch.Request{TenantID: tenantID, Surface: testSurface, Query: "seed", Limit: limit, Cursor: cursor},
		Order:   order,
		Filter:  filter,
	}
}

func TestSearchSeriesKeepsOnlyWhatEachFilterKeeps(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		alpha := publishedSeries(tenantID, "Seed Alpha")
		alpha.GenrePublicIDs = []string{"GENREMYSTERY"}
		alpha.TagSlugs = []string{"found-family"}
		alpha.Status = "ongoing"
		alpha.ScheduleWeekdays = []int32{1, 4}
		alpha.FreeEpisodeSurfaces = []string{testSurface}
		// Bravo is free on the app alone, which the web does not count.
		bravo := publishedSeries(tenantID, "Seed Bravo")
		bravo.GenrePublicIDs = []string{"GENREROMANCE"}
		bravo.TagSlugs = []string{"slow-burn"}
		bravo.Status = "completed"
		bravo.FreeEpisodeSurfaces = []string{"app"}
		charlie := publishedSeries(tenantID, "Seed Charlie")
		charlie.GenrePublicIDs = []string{"GENREMYSTERY", "GENREROMANCE"}
		charlie.TagSlugs = []string{"found-family", "slow-burn"}
		charlie.Status = "completed"
		charlie.ScheduleWeekdays = []int32{4}
		put(t, backend, alpha, bravo, charlie)

		text := func(value string) sql.NullString { return sql.NullString{String: value, Valid: true} }
		weekday := func(value int16) sql.NullInt16 { return sql.NullInt16{Int16: value, Valid: true} }
		for _, test := range []struct {
			name   string
			filter publishedseries.Filter
			want   []uuid.UUID
		}{
			{name: "none", want: []uuid.UUID{alpha.ID, bravo.ID, charlie.ID}},
			{name: "free on this surface", filter: publishedseries.Filter{HasFreeEpisodes: true}, want: []uuid.UUID{alpha.ID}},
			{name: "a genre", filter: publishedseries.Filter{GenrePublicID: text("GENREMYSTERY")}, want: []uuid.UUID{alpha.ID, charlie.ID}},
			{name: "a tag", filter: publishedseries.Filter{TagSlug: text("slow-burn")}, want: []uuid.UUID{bravo.ID, charlie.ID}},
			{name: "a status", filter: publishedseries.Filter{Status: text("completed")}, want: []uuid.UUID{bravo.ID, charlie.ID}},
			{name: "a weekday", filter: publishedseries.Filter{Weekday: weekday(4)}, want: []uuid.UUID{alpha.ID, charlie.ID}},
			// Sunday is 0, which is a weekday to keep rather than no filter.
			{name: "sunday", filter: publishedseries.Filter{Weekday: weekday(0)}},
			{name: "every filter at once", filter: publishedseries.Filter{GenrePublicID: text("GENREMYSTERY"), TagSlug: text("found-family"), Status: text("ongoing"), Weekday: weekday(1), HasFreeEpisodes: true}, want: []uuid.UUID{alpha.ID}},
			{name: "two filters no series satisfies both", filter: publishedseries.Filter{GenrePublicID: text("GENREROMANCE"), Status: text("ongoing")}},
		} {
			page := searchNarrowed(t, backend, narrowed(tenantID, publishedseries.TitleAsc, test.filter, 10, pagination.Cursor{}))
			if !slices.Equal(page.IDs, test.want) {
				t.Errorf("%s: hits = %v, want %v", test.name, page.IDs, test.want)
			}
		}
	})
}

func TestSearchSeriesSortsByEveryListOrder(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())
		now := time.Now()

		alpha := publishedSeries(tenantID, "Seed Alpha")
		alpha.PublishedAt = now.Add(-3 * time.Hour)
		alpha.LatestEpisodeAt = map[string]time.Time{testSurface: now.Add(-10 * time.Minute)}
		bravo := publishedSeries(tenantID, "Seed Bravo")
		bravo.PublishedAt = now.Add(-1 * time.Hour)
		bravo.LatestEpisodeAt = map[string]time.Time{testSurface: now.Add(-30 * time.Minute)}
		// Charlie's latest episode differs by surface, and Delta is on the app
		// alone, so each surface sorts by its own instants.
		charlie := publishedSeries(tenantID, "Seed Charlie")
		charlie.PublishedAt = now.Add(-2 * time.Hour)
		charlie.Surfaces = []string{"app", testSurface}
		charlie.LatestEpisodeAt = map[string]time.Time{testSurface: now.Add(-5 * time.Minute), "app": now.Add(-100 * time.Minute)}
		delta := publishedSeries(tenantID, "Seed Delta")
		delta.Surfaces = []string{"app"}
		delta.LatestEpisodeAt = map[string]time.Time{"app": now.Add(-time.Minute)}
		put(t, backend, alpha, bravo, charlie, delta)

		for _, test := range []struct {
			order publishedseries.Order
			want  []uuid.UUID
		}{
			{order: publishedseries.TitleAsc, want: []uuid.UUID{alpha.ID, bravo.ID, charlie.ID}},
			{order: publishedseries.TitleDesc, want: []uuid.UUID{charlie.ID, bravo.ID, alpha.ID}},
			{order: publishedseries.PublishedAtDesc, want: []uuid.UUID{bravo.ID, charlie.ID, alpha.ID}},
			{order: publishedseries.PublishedAtAsc, want: []uuid.UUID{alpha.ID, charlie.ID, bravo.ID}},
			{order: publishedseries.LatestEpisodeAtDesc, want: []uuid.UUID{charlie.ID, alpha.ID, bravo.ID}},
		} {
			page := searchNarrowed(t, backend, narrowed(tenantID, test.order, publishedseries.Filter{}, 10, pagination.Cursor{}))
			if !slices.Equal(page.IDs, test.want) {
				t.Errorf("%s: hits = %v, want %v", test.order.Name, page.IDs, test.want)
			}
		}

		app := narrowed(tenantID, publishedseries.LatestEpisodeAtDesc, publishedseries.Filter{}, 10, pagination.Cursor{})
		app.Surface = "app"
		assertIDs(t, "seed on app", searchNarrowed(t, backend, app).IDs, delta.ID, charlie.ID)
	})
}

// A sorted search pages forward and back through ties on the sorted value,
// which the id breaks in the order's direction.
func TestPagesThroughASortedSearchInBothDirections(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())
		at := time.Now().Add(-time.Hour).Truncate(time.Millisecond)

		var docs []Document
		for _, title := range []string{"Seed One", "Seed Two", "Seed Three", "Seed Four", "Seed Five"} {
			doc := publishedSeries(tenantID, title)
			doc.LatestEpisodeAt = map[string]time.Time{testSurface: at}
			docs = append(docs, doc)
		}
		put(t, backend, docs...)

		order := publishedseries.LatestEpisodeAtDesc
		all := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 10, pagination.Cursor{}))
		// Every instant is the same, so the order is the ids, newest first.
		want := make([]uuid.UUID, 0, len(docs))
		for index := len(docs) - 1; index >= 0; index-- {
			want = append(want, docs[index].ID)
		}
		assertIDs(t, "seed", all.IDs, want...)

		first := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 2, pagination.Cursor{}))
		second := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 2, decodeToken(t, first.NextToken)))
		third := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 2, decodeToken(t, second.NextToken)))
		if third.NextToken != "" {
			t.Fatalf("third page = %+v, want no next token", third)
		}
		assertIDs(t, "seed", slices.Concat(first.IDs, second.IDs, third.IDs), want...)

		back := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 2, decodeToken(t, third.PreviousToken)))
		assertIDs(t, "seed", back.IDs, second.IDs...)
		back = searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 2, decodeToken(t, back.PreviousToken)))
		assertIDs(t, "seed", back.IDs, first.IDs...)
		if back.PreviousToken != "" {
			t.Fatalf("page back to the start = %+v, want no previous token", back)
		}

		// The last hit gone, the page after the second is empty and hands back a
		// token that includes the second page's last hit.
		for _, id := range third.IDs {
			if err := backend.Delete(context.Background(), KindSeries, tenantID, id, 0); err != nil {
				t.Fatalf("Delete: %v", err)
			}
		}
		refresh(t, backend)
		empty := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 1, decodeToken(t, second.NextToken)))
		if len(empty.IDs) != 0 {
			t.Fatalf("page past the last hit = %v, want none", empty.IDs)
		}
		recovered := searchNarrowed(t, backend, narrowed(tenantID, order, publishedseries.Filter{}, 1, decodeToken(t, empty.PreviousToken)))
		assertIDs(t, "seed", recovered.IDs, second.IDs[len(second.IDs)-1])
	})
}

// A token names the order and the filters it was issued under, and another
// order or another filter is refused rather than read as a boundary that sits
// elsewhere in that list.
func TestATokenIsBoundToItsOrderAndFilters(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())

		free := publishedSeries(tenantID, "Seed Alpha")
		free.FreeEpisodeSurfaces = []string{testSurface}
		other := publishedSeries(tenantID, "Seed Bravo")
		other.FreeEpisodeSurfaces = []string{testSurface}
		put(t, backend, free, other)

		byTitle := searchNarrowed(t, backend, narrowed(tenantID, publishedseries.TitleAsc, publishedseries.Filter{}, 1, pagination.Cursor{}))
		byRelevance := searchNarrowed(t, backend, narrowed(tenantID, publishedseries.Order{}, publishedseries.Filter{}, 1, pagination.Cursor{}))
		onlyFree := publishedseries.Filter{HasFreeEpisodes: true}
		for _, test := range []struct {
			name   string
			token  string
			order  publishedseries.Order
			filter publishedseries.Filter
		}{
			{name: "another order", token: byTitle.NextToken, order: publishedseries.TitleDesc},
			{name: "a filter added", token: byTitle.NextToken, order: publishedseries.TitleAsc, filter: onlyFree},
			{name: "the order dropped", token: byTitle.NextToken},
			{name: "an order added", token: byRelevance.NextToken, order: publishedseries.TitleAsc},
			{name: "a filter added to relevance", token: byRelevance.NextToken, filter: onlyFree},
		} {
			_, err := backend.SearchSeries(context.Background(), narrowed(tenantID, test.order, test.filter, 1, decodeToken(t, test.token)))
			if !errors.Is(err, catalogsearch.ErrTokenForAnotherNarrowing) {
				t.Errorf("%s: error = %v, want %v", test.name, err, catalogsearch.ErrTokenForAnotherNarrowing)
			}
		}

		// The same order and filters accept it.
		next := searchNarrowed(t, backend, narrowed(tenantID, publishedseries.TitleAsc, publishedseries.Filter{}, 1, decodeToken(t, byTitle.NextToken)))
		assertIDs(t, "seed", next.IDs, other.ID)
	})
}

// Two titles the exact-match normalizer folds together, and two instants
// inside one millisecond, are two places in the list, so an explicit order
// keeps them apart rather than leaving them to the id. Each pair is created
// with the id that would put it in the wrong order on a tie.
func TestSearchSeriesOrdersWhatTheListTellsApart(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		tenantID := uuid.Must(uuid.NewV7())
		at := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC).Add(123*time.Millisecond + 456*time.Microsecond)

		lower := publishedSeries(tenantID, "seed a")
		lower.PublishedAt = at
		lower.LatestEpisodeAt = map[string]time.Time{testSurface: at}
		upper := publishedSeries(tenantID, "Seed A")
		upper.PublishedAt = at.Add(-time.Microsecond)
		upper.LatestEpisodeAt = map[string]time.Time{testSurface: at.Add(-time.Microsecond)}
		put(t, backend, lower, upper)

		for _, test := range []struct {
			order publishedseries.Order
			want  []uuid.UUID
		}{
			// Code point order puts upper case first, as the list does under a C
			// collation and on the Alpine images.
			{order: publishedseries.TitleAsc, want: []uuid.UUID{upper.ID, lower.ID}},
			{order: publishedseries.TitleDesc, want: []uuid.UUID{lower.ID, upper.ID}},
			{order: publishedseries.PublishedAtAsc, want: []uuid.UUID{upper.ID, lower.ID}},
			{order: publishedseries.PublishedAtDesc, want: []uuid.UUID{lower.ID, upper.ID}},
			{order: publishedseries.LatestEpisodeAtDesc, want: []uuid.UUID{lower.ID, upper.ID}},
		} {
			page := searchNarrowed(t, backend, narrowed(tenantID, test.order, publishedseries.Filter{}, 10, pagination.Cursor{}))
			if !slices.Equal(page.IDs, test.want) {
				t.Errorf("%s: hits = %v, want %v", test.order.Name, page.IDs, test.want)
			}
			// A page of one reaches the second through a token that carries the
			// first's value at the same precision.
			first := searchNarrowed(t, backend, narrowed(tenantID, test.order, publishedseries.Filter{}, 1, pagination.Cursor{}))
			second := searchNarrowed(t, backend, narrowed(tenantID, test.order, publishedseries.Filter{}, 1, decodeToken(t, first.NextToken)))
			if got := slices.Concat(first.IDs, second.IDs); !slices.Equal(got, test.want) {
				t.Errorf("%s paged: hits = %v, want %v", test.order.Name, got, test.want)
			}
		}
	})
}

// A definition built on analysis-nori splits a Korean title into its words, so
// one word of it finds it.
func TestAKoreanDefinitionFindsAHangulTitleByOneOfItsWords(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngineWithLanguagePlugins(t, func(t *testing.T, engine testutil.SearchEngine) {
		tenantID := uuid.Must(uuid.NewV7())
		song := publishedSeries(tenantID, "바다의 노래")
		other := publishedSeries(tenantID, "별을 쫓는 아이")

		korean := newTestBackend(t, engine, koreanAnalysis)
		put(t, korean, song, other)
		for _, query := range []string{"바다", "노래", "바다의 노래"} {
			assertIDs(t, query, searchSeries(t, korean, tenantID, query, 10, pagination.Cursor{}).IDs, song.ID)
		}
		for _, query := range []string{"별", "아이"} {
			assertIDs(t, query, searchSeries(t, korean, tenantID, query, 10, pagination.Cursor{}).IDs, other.ID)
		}
		// One edit is another word in Hangul, never a typo of this one.
		assertIDs(t, "바디", searchSeries(t, korean, tenantID, "바디", 10, pagination.Cursor{}).IDs)
	})
}

// A definition built on analysis-smartcn splits a Chinese title into its words,
// so one word of it finds it.
func TestAChineseDefinitionFindsATitleByOneOfItsWords(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngineWithLanguagePlugins(t, func(t *testing.T, engine testutil.SearchEngine) {
		tenantID := uuid.Must(uuid.NewV7())
		earth := publishedSeries(tenantID, "流浪地球的故事")
		other := publishedSeries(tenantID, "三体问题")

		chinese := newTestBackend(t, engine, chineseAnalysis)
		put(t, chinese, earth, other)
		for _, query := range []string{"地球", "故事", "流浪地球的故事"} {
			assertIDs(t, query, searchSeries(t, chinese, tenantID, query, 10, pagination.Cursor{}).IDs, earth.ID)
		}
	})
}

// A rebuild builds its index with the analysis the backend was configured
// with, which is how a changed definition reaches the index the alias names.
// The default definition keeps 「별을」 one token, so a query of the noun alone
// finds the title only once the alias names an index built on analysis-nori.
func TestARebuildBuildsTheIndexWithTheConfiguredAnalysis(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngineWithLanguagePlugins(t, func(t *testing.T, engine testutil.SearchEngine) {
		ctx := context.Background()
		tenantID := uuid.Must(uuid.NewV7())
		star := publishedSeries(tenantID, "별을 쫓는 아이")
		original := newTestBackend(t, engine)
		put(t, original, star)
		assertIDs(t, "별", searchSeries(t, original, tenantID, "별", 10, pagination.Cursor{}).IDs)

		korean, err := ParseAnalysis([]byte(koreanAnalysis))
		if err != nil {
			t.Fatal(err)
		}
		reconfigured := &Backend{client: original.client, index: original.index, analysis: korean}
		rebuild, err := reconfigured.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		if err := rebuild.PutAll(ctx, []Document{star}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		if err := rebuild.Swap(ctx); err != nil {
			t.Fatalf("Swap: %v", err)
		}
		assertIDs(t, "별", searchSeries(t, original, tenantID, "별", 10, pagination.Cursor{}).IDs, star.ID)
	})
}

// The default is accepted by an engine with no plugin installed, and a
// definition built on a language's plugin by one that has it.
func TestCheckAnalysisAcceptsWhatTheEngineBuildsAnIndexFrom(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		analyses := map[string]string{"default": ""}
		if engine.LanguagePlugins {
			analyses["japanese"], analyses["korean"], analyses["chinese"] = japaneseAnalysis, koreanAnalysis, chineseAnalysis
		}
		for name, analysis := range analyses {
			cfg := Config{URL: engine.URL, Index: backend.index}
			if analysis != "" {
				canonical, err := ParseAnalysis([]byte(analysis))
				if err != nil {
					t.Fatal(err)
				}
				cfg.Analysis = canonical
			}
			if err := CheckAnalysis(context.Background(), cfg); err != nil {
				t.Fatalf("CheckAnalysis(%s): %v", name, err)
			}
		}
		// The scratch indices are gone, and the catalog index is untouched.
		resp, err := backend.client.Indices.Get(context.Background(), &opensearchapi.IndicesGetReq{Indices: []string{backend.index + scratchIndexInfix + "*"}})
		if err != nil {
			t.Fatalf("list scratch indices: %v", err)
		}
		if len(resp.Entries) != 0 {
			t.Fatalf("scratch indices left behind: %v", slices.Collect(maps.Keys(resp.Entries)))
		}
	})
}

func TestCheckAnalysisReportsTheEnginesReason(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		analysis, err := ParseAnalysis([]byte(`{
		  "analyzer": {
		    "written_form": {"type": "custom", "tokenizer": "no_such_tokenizer"},
		    "alternate_form": {"type": "custom", "tokenizer": "standard"}
		  },
		  "normalizer": {"exact_match": {"type": "custom", "filter": ["lowercase"]}}
		}`))
		if err != nil {
			t.Fatal(err)
		}
		err = CheckAnalysis(context.Background(), Config{URL: engine.URL, Index: backend.index, Analysis: analysis})
		var refused *AnalysisRefusedError
		if !errors.As(err, &refused) || !strings.Contains(refused.Reason, "no_such_tokenizer") {
			t.Fatalf("CheckAnalysis error = %v, want the engine's refusal naming no_such_tokenizer", err)
		}
	})
}

// The plugins are read from an answer filtered down to their names, which
// still holds every node, and the engine names itself.
func TestProbeEngineListsThePluginsTheNodeHas(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		probe, err := ProbeEngine(context.Background(), Config{URL: engine.URL})
		if err != nil {
			t.Fatalf("ProbeEngine: %v", err)
		}
		want := map[string]string{"opensearch": ProductOpenSearch, "elasticsearch": ProductElasticsearch}[engine.Name]
		if probe.Product != want || probe.Version == "" || !probe.PluginsListed {
			t.Fatalf("ProbeEngine = %+v, want %s with its plugins listed", probe, want)
		}
		languagePlugins := []string{"analysis-icu", "analysis-kuromoji", "analysis-nori", "analysis-smartcn"}
		for _, plugin := range languagePlugins {
			if slices.Contains(probe.Plugins, plugin) != engine.LanguagePlugins {
				t.Fatalf("ProbeEngine plugins = %v, want %s listed only on a node that has the language plugins", probe.Plugins, plugin)
			}
		}
	})
}

// newLocaleBackend is newTestBackend with an index for each of locales.
func newLocaleBackend(t *testing.T, engine testutil.SearchEngine, locales ...string) *Backend {
	t.Helper()
	backend, err := New(context.Background(), Config{URL: engine.URL, Index: "catalog-test-" + uuid.NewString(), Locales: locales})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { deleteIndices(backend) })
	return backend
}

func refreshAll(t *testing.T, backend *Backend) {
	t.Helper()
	if _, err := backend.client.Indices.Refresh(context.Background(), &opensearchapi.IndicesRefreshReq{Indices: []string{backend.index + "-*"}}); err != nil {
		t.Fatalf("refresh: %v", err)
	}
}

func searchIn(t *testing.T, backend *Backend, search func(*Backend, context.Context, catalogsearch.Request) (catalogsearch.Page, error), tenantID uuid.UUID, locale, query string) []uuid.UUID {
	t.Helper()
	page, err := search(backend, context.Background(), catalogsearch.Request{TenantID: tenantID, Surface: testSurface, Query: query, Locale: locale, Limit: 10})
	if err != nil {
		t.Fatalf("search %q in %s: %v", query, locale, err)
	}
	return page.IDs
}

func searchSeriesIn(b *Backend, ctx context.Context, req catalogsearch.Request) (catalogsearch.Page, error) {
	return b.SearchSeries(ctx, catalogsearch.SeriesRequest{Request: req})
}

// Each language's index carries the title and the synopsis a reader in it is
// shown, so a search in one language finds a series by its text in that
// language and not by a word only in another's. A creator is the same in every
// index.
func TestASearchInALanguageMatchesTheTextShownInIt(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja", "en")
		tenantID := uuid.Must(uuid.NewV7())

		railroad := publishedSeries(tenantID, "銀河鉄道の夜")
		railroad.Translations = map[string]Translation{
			"ja": {Title: "銀河鉄道の夜", Synopsis: "ジョバンニの旅"},
			"en": {Title: "Night on the Galactic Railroad", Synopsis: "Giovanni travels the stars"},
		}
		creator := Document{Kind: KindCreator, TenantID: tenantID, ID: uuid.Must(uuid.NewV7()), Name: "Kenji Miyazawa", Surfaces: []string{testSurface}, PublishedAt: time.Now().Add(-time.Hour)}
		if err := backend.PutAll(context.Background(), []Document{railroad, creator}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		refreshAll(t, backend)

		assertIDs(t, "galactic in en", searchIn(t, backend, searchSeriesIn, tenantID, "en", "galactic"), railroad.ID)
		assertIDs(t, "giovanni in en", searchIn(t, backend, searchSeriesIn, tenantID, "en", "giovanni"), railroad.ID)
		assertIDs(t, "銀河鉄道 in en", searchIn(t, backend, searchSeriesIn, tenantID, "en", "銀河鉄道"))
		assertIDs(t, "銀河鉄道 in ja", searchIn(t, backend, searchSeriesIn, tenantID, "ja", "銀河鉄道"), railroad.ID)
		assertIDs(t, "galactic in ja", searchIn(t, backend, searchSeriesIn, tenantID, "ja", "galactic"))
		for _, locale := range []string{"ja", "en"} {
			assertIDs(t, "miyazawa in "+locale, searchIn(t, backend, (*Backend).SearchCreators, tenantID, locale, "miyazawa"), creator.ID)
		}
	})
}

// A title order sorts by the title shown in the language searched in.
func TestATitleOrderSortsByTheTitleOfTheLanguage(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja", "en")
		tenantID := uuid.Must(uuid.NewV7())

		one := publishedSeries(tenantID, "Seed B")
		one.Translations = map[string]Translation{"ja": {Title: "Seed B"}, "en": {Title: "Seed A"}}
		two := publishedSeries(tenantID, "Seed A")
		two.Translations = map[string]Translation{"ja": {Title: "Seed A"}, "en": {Title: "Seed B"}}
		if err := backend.PutAll(context.Background(), []Document{one, two}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		refreshAll(t, backend)

		for locale, want := range map[string][]uuid.UUID{"ja": {two.ID, one.ID}, "en": {one.ID, two.ID}} {
			req := narrowed(tenantID, publishedseries.TitleAsc, publishedseries.Filter{}, 10, pagination.Cursor{})
			req.Locale = locale
			assertIDs(t, "seed by title in "+locale, searchNarrowed(t, backend, req).IDs, want...)
		}
	})
}

// A token is bound to the language it was issued in, since another
// language's search is another list of hits.
func TestATokenIsBoundToItsLanguage(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja", "en")
		tenantID := uuid.Must(uuid.NewV7())
		if err := backend.PutAll(context.Background(), []Document{publishedSeries(tenantID, "Seed One"), publishedSeries(tenantID, "Seed Two")}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		refreshAll(t, backend)

		first := catalogsearch.SeriesRequest{Request: catalogsearch.Request{TenantID: tenantID, Surface: testSurface, Query: "seed", Locale: "ja", Limit: 1}}
		page := searchNarrowed(t, backend, first)
		next := first
		next.Locale = "en"
		next.Cursor = decodeToken(t, page.NextToken)
		if _, err := backend.SearchSeries(context.Background(), next); !errors.Is(err, catalogsearch.ErrTokenForAnotherNarrowing) {
			t.Fatalf("SearchSeries with a token from another language = %v, want ErrTokenForAnotherNarrowing", err)
		}
	})
}

// A first start puts each language's index behind an alias of its own,
// lowercased the way an index name has to be.
func TestEnsureIndexCreatesAnIndexBehindEveryLanguagesAlias(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja", "zh-Hans")
		for _, alias := range []string{backend.index + "-ja", backend.index + "-zh-hans"} {
			indices, err := backend.aliasIndices(context.Background(), alias)
			if err != nil {
				t.Fatalf("aliasIndices: %v", err)
			}
			if want := []string{alias + initialIndexSuffix}; !slices.Equal(indices, want) {
				t.Fatalf("alias %q names %v, want %v", alias, indices, want)
			}
		}
	})
}

// A rebuild fills a new index for every language and moves every alias onto
// its own in one step.
func TestRebuildMovesEveryLanguagesAlias(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja", "en")
		tenantID := uuid.Must(uuid.NewV7())
		ctx := context.Background()

		rebuild, err := backend.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		seed := publishedSeries(tenantID, "Seed")
		if err := rebuild.PutAll(ctx, []Document{seed}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		if err := rebuild.Swap(ctx); err != nil {
			t.Fatalf("Swap: %v", err)
		}
		var named []string
		for _, locale := range []string{"ja", "en"} {
			indices, err := backend.aliasIndices(ctx, LocaleAlias(backend.index, locale))
			if err != nil {
				t.Fatalf("aliasIndices: %v", err)
			}
			named = append(named, indices...)
			assertIDs(t, "seed in "+locale, searchIn(t, backend, searchSeriesIn, tenantID, locale, "seed"), seed.ID)
		}
		if slices.Sort(named); !slices.Equal(named, rebuild.Indices()) {
			t.Fatalf("aliases name %v after the swap, want %v", named, rebuild.Indices())
		}
	})
}

// A rebuild starts by deleting what earlier builds and analysis checks left
// behind: an index no alias names under a rebuilt index's name, and a scratch
// index. The indices the aliases name, and an index whose name only starts
// like one of a language's, stay.
func TestARebuildDeletesTheIndicesEarlierBuildsLeftBehind(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja", "en")
		ctx := context.Background()
		body, err := indexDefinition("", "")
		if err != nil {
			t.Fatal(err)
		}
		killed := LocaleAlias(backend.index, "ja") + "-20260101000000000"
		scratch := backend.index + scratchIndexInfix + "0123456789abcdef"
		another := LocaleAlias(backend.index, "ja") + "-jp-20260101000000000"
		for _, index := range []string{killed, scratch, another} {
			if err := backend.createIndex(ctx, index, body); err != nil {
				t.Fatalf("create %s: %v", index, err)
			}
		}
		serving := map[string][]string{}
		for _, locale := range []string{"ja", "en"} {
			alias := LocaleAlias(backend.index, locale)
			indices, err := backend.aliasIndices(ctx, alias)
			if err != nil {
				t.Fatalf("aliasIndices: %v", err)
			}
			serving[alias] = indices
		}

		rebuild, err := backend.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		t.Cleanup(func() { _ = rebuild.Abort(context.Background()) })

		for _, index := range []string{killed, scratch} {
			if exists, err := backend.nameExists(ctx, index); err != nil || exists {
				t.Fatalf("%s exists = %v (%v), want it deleted", index, exists, err)
			}
		}
		if exists, err := backend.nameExists(ctx, another); err != nil || !exists {
			t.Fatalf("%s exists = %v (%v), want it kept", another, exists, err)
		}
		for alias, want := range serving {
			indices, err := backend.aliasIndices(ctx, alias)
			if err != nil {
				t.Fatalf("aliasIndices: %v", err)
			}
			if !slices.Equal(indices, want) {
				t.Fatalf("%s names %v after the rebuild started, want %v", alias, indices, want)
			}
		}
	})
}

// An analysis check deletes its scratch index whenever it is done, which can
// be between the rebuild listing it and deleting it.
func TestDeletingLeftoversPassesOverOneAlreadyGone(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newLocaleBackend(t, engine, "ja")
		ctx := context.Background()
		body, err := indexDefinition("", "")
		if err != nil {
			t.Fatal(err)
		}
		killed := LocaleAlias(backend.index, "ja") + "-20260101000000000"
		if err := backend.createIndex(ctx, killed, body); err != nil {
			t.Fatalf("create %s: %v", killed, err)
		}
		gone := backend.index + scratchIndexInfix + "0123456789abcdef"

		if err := backend.deleteIfPresent(ctx, []string{gone, killed}); err != nil {
			t.Fatalf("deleteIfPresent: %v", err)
		}
		if exists, err := backend.nameExists(ctx, killed); err != nil || exists {
			t.Fatalf("%s exists = %v (%v), want it deleted", killed, exists, err)
		}
	})
}

// A language given an analysis of its own has its index created and rebuilt
// with it, and every other language's with the shared one. The default
// definition keeps 「별을」 one token, so the noun alone finds the title only in
// an index built on analysis-nori.
func TestALanguagesOwnAnalysisBuildsItsIndexAlone(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngineWithLanguagePlugins(t, func(t *testing.T, engine testutil.SearchEngine) {
		ctx := context.Background()
		korean, err := ParseAnalysis([]byte(koreanAnalysis))
		if err != nil {
			t.Fatal(err)
		}
		backend, err := New(ctx, Config{URL: engine.URL, Index: "catalog-test-" + uuid.NewString(), Locales: []string{"ja", "ko"}, LocaleAnalyses: map[string]string{"ko": korean}})
		if err != nil {
			t.Fatalf("New: %v", err)
		}
		t.Cleanup(func() { deleteIndices(backend) })
		tenantID := uuid.Must(uuid.NewV7())
		star := publishedSeries(tenantID, "별을 쫓는 아이")
		star.Translations = map[string]Translation{"ja": {Title: "별을 쫓는 아이"}, "ko": {Title: "별을 쫓는 아이"}}
		if err := backend.PutAll(ctx, []Document{star}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		refreshAll(t, backend)
		assertIDs(t, "별 in ko", searchIn(t, backend, searchSeriesIn, tenantID, "ko", "별"), star.ID)
		assertIDs(t, "별 in ja", searchIn(t, backend, searchSeriesIn, tenantID, "ja", "별"))

		// The rebuild of a backend that has the Korean definition for ja
		// instead moves it there.
		swapped := &Backend{client: backend.client, index: backend.index, localeAnalyses: map[string]string{"ja": korean}, locales: backend.locales}
		rebuild, err := swapped.StartRebuild(ctx)
		if err != nil {
			t.Fatalf("StartRebuild: %v", err)
		}
		if err := rebuild.PutAll(ctx, []Document{star}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		if err := rebuild.Swap(ctx); err != nil {
			t.Fatalf("Swap: %v", err)
		}
		assertIDs(t, "별 in ja after the rebuild", searchIn(t, backend, searchSeriesIn, tenantID, "ja", "별"), star.ID)
		assertIDs(t, "별 in ko after the rebuild", searchIn(t, backend, searchSeriesIn, tenantID, "ko", "별"))
	})
}

// A deleted tenant's documents leave every index, tombstones included, and no
// other tenant's go with them.
func TestDeleteTenantRemovesOnlyThatTenantsDocuments(t *testing.T) {
	t.Parallel()
	testutil.EachSearchEngine(t, func(t *testing.T, engine testutil.SearchEngine) {
		backend := newTestBackend(t, engine)
		deleted := uuid.Must(uuid.NewV7())
		kept := uuid.Must(uuid.NewV7())
		published := time.Now().Add(-time.Hour)
		put(t, backend,
			publishedSeries(deleted, "Seed Garden"),
			Document{Kind: KindCreator, TenantID: deleted, ID: uuid.Must(uuid.NewV7()), Name: "Kenji", Surfaces: []string{testSurface}, PublishedAt: published},
			Document{Kind: KindLabel, TenantID: deleted, ID: uuid.Must(uuid.NewV7())},
			publishedSeries(kept, "Seed Garden"),
		)
		if got := countTenantDocuments(t, backend, deleted); got != 3 {
			t.Fatalf("the tenant holds %d documents before the delete, want 3", got)
		}

		if err := backend.DeleteTenant(context.Background(), deleted); err != nil {
			t.Fatalf("DeleteTenant: %v", err)
		}
		if got := countTenantDocuments(t, backend, deleted); got != 0 {
			t.Errorf("the deleted tenant holds %d documents, want none", got)
		}
		if got := countTenantDocuments(t, backend, kept); got != 1 {
			t.Errorf("the other tenant holds %d documents, want its one", got)
		}
		// A tenant with nothing left in the index is deleted again without
		// complaint, as a pass that resumes an erasure does.
		if err := backend.DeleteTenant(context.Background(), deleted); err != nil {
			t.Fatalf("DeleteTenant again: %v", err)
		}

		// A write no refresh has made visible yet, as the worker's last index
		// update before the tenant's rows were deleted can be, is deleted too.
		if err := backend.PutAll(context.Background(), []Document{publishedSeries(deleted, "Seed Garden")}); err != nil {
			t.Fatalf("PutAll: %v", err)
		}
		if err := backend.DeleteTenant(context.Background(), deleted); err != nil {
			t.Fatalf("DeleteTenant after an unrefreshed write: %v", err)
		}
		refresh(t, backend)
		if got := countTenantDocuments(t, backend, deleted); got != 0 {
			t.Errorf("the deleted tenant holds %d documents written before the delete, want none", got)
		}
	})
}

// countTenantDocuments counts every document of tenantID, published or not.
func countTenantDocuments(t *testing.T, backend *Backend, tenantID uuid.UUID) int {
	t.Helper()
	resp, err := backend.client.Search(context.Background(), &opensearchapi.SearchReq{
		Indices:    []string{backend.index},
		BodyReader: strings.NewReader(`{"size":100,"query":{"term":{"tenant_id":"` + tenantID.String() + `"}}}`),
		Params:     &opensearchapi.SearchParams{Routing: []string{tenantID.String()}},
	})
	if err != nil {
		t.Fatalf("count the tenant's documents: %v", err)
	}
	return len(resp.Hits.Hits)
}
