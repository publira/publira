package opensearchbackend

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/opensearch-project/opensearch-go/v5"
	"github.com/opensearch-project/opensearch-go/v5/opensearchapi"
)

// The catalog index is the mapping in mappings.json with the analysis the
// platform saved, the default one where it saved none (analysis.go). There is
// one for each language a reader searches in, built from the same definition,
// and a search reads the index of the reader's language. A series document in
// it carries the title and the synopsis a reader in that language is shown,
// so a series with no translation in the language is found by the one shown
// in its place; a creator's or a label's is the same in every index. Every
// tenant shares the indices, and tenant_id is both the filter every search
// carries and the routing key every request is sent with, so a tenant's
// documents sit on one shard and a search reads only that shard.
//
// Each language's index is reached by an alias named after the configured
// one rather than by its own name, so a rebuild can fill new indices under
// names of their own and move every alias onto them in one step.
//
// The title, the name, and the names of a series' creators are analyzed twice:
// as they are written, and in the alternate form a query may be typed in. The
// keyword sub-fields are the exact match and the sort key of a ranked search,
// normalized by the exact-match normalizer.
//
// A series also carries what the published series list narrows and sorts by.
// title.sort is the title as it is written, which an explicit title order
// sorts by: the list orders the stored title, so two titles the normalizer
// would fold together are still two places in it. The engine compares it
// code point by code point, the order PostgreSQL gives the list under a C
// collation and under the en_US.utf8 locale the Alpine images run on; a
// database on a linguistic collation orders the list its own way, which the
// engine cannot follow. The instants are date_nanos rather than date because
// the list compares them at PostgreSQL's microsecond precision, and two series
// a millisecond would make equal are two places in it as well.
// latest_episode_at is an object with one instant per surface, mapped by a
// dynamic template under an otherwise strict mapping, so the index names no
// surface of its own: a surface the catalog gains is a key the first document
// on it adds.

// Kind is the type of a catalog document.
type Kind string

const (
	KindSeries  Kind = "series"
	KindCreator Kind = "creator"
	KindLabel   Kind = "label"
)

// Document is one searchable row of a tenant's catalog, which the backend
// writes into the index of every language.
type Document struct {
	Kind     Kind
	TenantID uuid.UUID
	ID       uuid.UUID
	// Title and Synopsis are a series' text in its tenant's default language,
	// which the one index of an install that predates per-language indices
	// carries. Name is a creator's or a label's.
	Title    string
	Synopsis string
	Name     string
	// Translations are a series' title and synopsis in each language, as a
	// reader in it is shown them, which that language's index carries. A
	// language they leave out is given Title and Synopsis.
	Translations map[string]Translation
	// CreatorNames are the names of the creators a series credits, the same in
	// every language. Each is a creator's Name, so a write that changes one
	// rewrites the series that credit the creator as well.
	CreatorNames []string
	// Surfaces are the surfaces the row is published on, and PublishedAt the
	// instant from which it is; a search only finds it on one of those surfaces
	// once that instant has passed. A creator or a label is published through
	// its series, so it carries every surface one of its published series is
	// on, from the earliest of their instants. That may let a search find it
	// on a surface a moment early, never late, and the handlers drop any hit
	// they cannot show.
	//
	// A row published on no surface is one no search returns, so writing it
	// stores a tombstone in place of its document: the identity and the version
	// with no surface and no text, which every search's surface filter leaves
	// out. A delete would not do, because the engine keeps a deleted document's
	// version only for index.gc_deletes (60s by default), after which a write
	// read before the row was unpublished would bring the document back.
	Surfaces    []string
	PublishedAt time.Time
	// The rest is a series' alone: the facts the published series list narrows
	// and sorts by, in the shape its filters name them. FreeEpisodeSurfaces are
	// the surfaces a free episode of the series is open on, and LatestEpisodeAt
	// the instant of the newest episode published on each surface the series
	// is, its own PublishedAt where there is none. Both change when a free
	// window or a scheduled episode passes its instant, which is why a ticker
	// job queues a sync for the series at each such boundary.
	GenrePublicIDs      []string
	TagSlugs            []string
	Status              string
	ScheduleWeekdays    []int32
	FreeEpisodeSurfaces []string
	LatestEpisodeAt     map[string]time.Time
	// Version orders the writes of one document: a write is refused when the
	// document holds a higher version, so a row read before another write can
	// never overwrite what that write left. It is the instant the row was read
	// at, in microseconds, and equal versions replace each other.
	Version int64
}

// Translation is a series' text in one language.
type Translation struct {
	Title    string
	Synopsis string
}

// text is the title and the synopsis doc carries in the index of locale.
func (d Document) text(locale string) (string, string) {
	if translation, ok := d.Translations[locale]; ok && locale != "" {
		return translation.Title, translation.Synopsis
	}
	return d.Title, d.Synopsis
}

// target is one catalog index the backend writes into: the alias it is
// reached by, and the language its series are in, empty for the one index of
// an install that predates per-language indices.
type target struct {
	alias  string
	locale string
}

// targets are the backend's catalog indices, in the order of its locales.
func (b *Backend) targets() []target {
	if len(b.locales) == 0 {
		return []target{{alias: b.index}}
	}
	targets := make([]target, len(b.locales))
	for index, locale := range b.locales {
		targets[index] = target{alias: LocaleAlias(b.index, locale), locale: locale}
	}
	return targets
}

// analysisOf is what the index of t is created with: its language's own
// analysis, or the backend's.
func (b *Backend) analysisOf(t target) string {
	if analysis, ok := b.localeAnalyses[t.locale]; ok && t.locale != "" {
		return analysis
	}
	return b.analysis
}

// Searches reports whether the backend has an index a search in locale reads.
// The one index of an install that predates per-language indices is read in
// every language.
func (b *Backend) Searches(locale string) bool {
	return len(b.locales) == 0 || slices.Contains(b.locales, locale)
}

// searchIndex is the alias a search in locale reads.
func (b *Backend) searchIndex(locale string) (string, error) {
	if len(b.locales) == 0 {
		return b.index, nil
	}
	if !b.Searches(locale) {
		return "", fmt.Errorf("opensearchbackend: no catalog index is built for the locale %q", locale)
	}
	return LocaleAlias(b.index, locale), nil
}

type documentSource struct {
	Kind        Kind       `json:"kind"`
	TenantID    string     `json:"tenant_id"`
	EntityID    string     `json:"entity_id"`
	Surfaces    []string   `json:"surfaces"`
	PublishedAt *time.Time `json:"published_at,omitempty"`
	Title       string     `json:"title,omitempty"`
	Synopsis    string     `json:"synopsis,omitempty"`
	Name        string     `json:"name,omitempty"`

	CreatorNames        []string             `json:"creator_names,omitempty"`
	GenrePublicIDs      []string             `json:"genre_public_ids,omitempty"`
	TagSlugs            []string             `json:"tag_slugs,omitempty"`
	Status              string               `json:"status,omitempty"`
	ScheduleWeekdays    []int32              `json:"schedule_weekdays,omitempty"`
	FreeEpisodeSurfaces []string             `json:"free_episode_surfaces,omitempty"`
	LatestEpisodeAt     map[string]time.Time `json:"latest_episode_at,omitempty"`
}

func (k Kind) valid() bool {
	switch k {
	case KindSeries, KindCreator, KindLabel:
		return true
	default:
		return false
	}
}

// documentID keeps the three kinds apart in one index.
func documentID(kind Kind, id uuid.UUID) string {
	return string(kind) + ":" + id.String()
}

// initialIndexSuffix names the index a first start creates behind an alias. A
// fixed name is what keeps two processes starting at once from creating two.
const initialIndexSuffix = "-initial"

// EnsureIndex creates the catalog index of each language behind its alias,
// with the analysis the backend was configured with for it, unless the alias, or an
// index of that name, already exists. What exists is left as it is, its
// analysis and mappings included: changing them is a rebuild, not something a
// starting process does on its own. A field the mapping has gained is added
// by the first write that carries it ([Backend.bulk]).
func (b *Backend) EnsureIndex(ctx context.Context) error {
	for _, t := range b.targets() {
		exists, err := b.nameExists(ctx, t.alias)
		if err != nil {
			return err
		}
		if exists {
			continue
		}
		body, err := indexDefinition(b.analysisOf(t), t.alias)
		if err != nil {
			return err
		}
		if err := b.createIndex(ctx, t.alias+initialIndexSuffix, body); err != nil && !alreadyExists(err) {
			return err
		}
	}
	return nil
}

// nameExists reports whether name is an index or an alias.
func (b *Backend) nameExists(ctx context.Context, name string) (bool, error) {
	resp, err := b.client.Indices.Exists(ctx, &opensearchapi.IndicesExistsReq{Indices: []string{name}})
	if resp != nil && resp.StatusCode == http.StatusNotFound {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("opensearchbackend: look up %q: %w", name, err)
	}
	return true, nil
}

func (b *Backend) createIndex(ctx context.Context, name string, body []byte) error {
	if _, err := b.client.Indices.Create(ctx, opensearchapi.IndicesCreateReq{
		Index:      name,
		BodyReader: bytes.NewReader(body),
	}); err != nil {
		return fmt.Errorf("opensearchbackend: create index %q: %w", name, err)
	}
	return nil
}

func alreadyExists(err error) bool {
	var structErr *opensearch.StructError
	return errors.As(err, &structErr) && structErr.Err.Type == "resource_already_exists_exception"
}

// Put writes doc into every language's index, replacing the document of the
// same row, or a tombstone in its place when doc is published on no surface.
func (b *Backend) Put(ctx context.Context, doc Document) error {
	return b.write(ctx, liveIndex, []Document{doc}, "")
}

// liveIndex writes into the index an alias names.
func liveIndex(t target) string {
	return t.alias
}

// Delete replaces the document of a row with a tombstone, unless the document
// holds a version above the one given.
func (b *Backend) Delete(ctx context.Context, kind Kind, tenantID, id uuid.UUID, version int64) error {
	return b.Put(ctx, Document{Kind: kind, TenantID: tenantID, ID: id, Version: version})
}

// PutAll writes docs the way Put writes each of them.
func (b *Backend) PutAll(ctx context.Context, docs []Document) error {
	return b.write(ctx, liveIndex, docs, "")
}

// PutAllSearchable writes docs the way PutAll does, and returns only once a
// search can find them. The engine shows a written document to a search after
// the index next refreshes, and this holds the response until then instead of
// refreshing at once: a caller about to tell a cache that the search's answer
// changed waits one refresh interval at most, and costs the engine no refresh
// of its own.
func (b *Backend) PutAllSearchable(ctx context.Context, docs []Document) error {
	return b.write(ctx, liveIndex, docs, "wait_for")
}

// bulkBatchSize bounds the documents one bulk request carries, counting each
// language's copy apart, so a tenant's whole catalog is not one request body.
const bulkBatchSize = 500

// versionType makes a write of an equal version replace the document: two
// reads of one snapshot carry the same row, and either may land last.
const versionType = "external_gte"

type bulkAction struct {
	Index       string `json:"_index"`
	ID          string `json:"_id"`
	Routing     string `json:"routing"`
	Version     int64  `json:"version"`
	VersionType string `json:"version_type"`
}

// write sends docs in batches to the index into names for each of the
// backend's targets. refresh is the bulk request's refresh parameter, empty to
// answer as soon as the engine holds the documents.
func (b *Backend) write(ctx context.Context, into func(target) string, docs []Document, refresh string) error {
	targets := b.targets()
	batch := max(1, bulkBatchSize/len(targets))
	for start := 0; start < len(docs); start += batch {
		if err := b.bulk(ctx, targets, into, docs[start:min(start+batch, len(docs))], refresh); err != nil {
			return err
		}
	}
	return nil
}

// bulk sends one batch. An index built before the mapping gained a field
// refuses a document that carries it, because the mapping is strict, so the
// mapping is brought up to this build's and the batch sent once more: the worker
// of a new release keeps the index of the release before up to date without a
// rebuild. What the documents already in the index lack is filled in by the
// writes that replace them, or by a rebuild for all of them at once.
func (b *Backend) bulk(ctx context.Context, targets []target, into func(target) string, docs []Document, refresh string) error {
	err := b.sendBulk(ctx, targets, into, docs, refresh)
	var refused *unmappedFieldError
	if !errors.As(err, &refused) {
		return err
	}
	if err := b.addMissingFields(ctx, targets, into); err != nil {
		return errors.Join(refused, err)
	}
	return b.sendBulk(ctx, targets, into, docs, refresh)
}

// unmappedFieldType is the error both engines refuse a document with when it
// carries a field a strict mapping does not have.
const unmappedFieldType = "strict_dynamic_mapping_exception"

// unmappedFieldError is a document refused for a field its index does not map.
type unmappedFieldError struct {
	err error
}

func (e *unmappedFieldError) Error() string { return e.err.Error() }
func (e *unmappedFieldError) Unwrap() error { return e.err }

// addMissingFields adds the fields of this build's mapping that the indices
// written into do not have. The engine keeps every field they already have,
// one this build no longer names included.
func (b *Backend) addMissingFields(ctx context.Context, targets []target, into func(target) string) error {
	for _, t := range targets {
		index := into(t)
		if _, err := b.client.Indices.PutMapping(ctx, &opensearchapi.IndicesPutMappingReq{
			Indices:    []string{index},
			BodyReader: bytes.NewReader(mappings),
		}); err != nil {
			return fmt.Errorf("opensearchbackend: add the fields %q is missing to its mapping: %w", index, err)
		}
	}
	return nil
}

func (b *Backend) sendBulk(ctx context.Context, targets []target, into func(target) string, docs []Document, refresh string) error {
	var body bytes.Buffer
	encoder := json.NewEncoder(&body)
	for _, doc := range docs {
		if !doc.Kind.valid() {
			return fmt.Errorf("opensearchbackend: unknown document kind %q", doc.Kind)
		}
		for _, t := range targets {
			if err := encodeDocument(encoder, into(t), t.locale, doc); err != nil {
				return err
			}
		}
	}

	// A document that refuses its write comes back as a partial failure, with
	// the response still read, so which items failed is taken from the
	// response rather than from the error.
	req := opensearchapi.BulkReq{Body: &body}
	if refresh != "" {
		req.Params = &opensearchapi.BulkParams{Refresh: refresh}
	}
	resp, err := b.client.Doc.Bulk(ctx, req)
	var partial *opensearchapi.PartialBulkError
	if err != nil && !errors.As(err, &partial) {
		return fmt.Errorf("opensearchbackend: write the catalog behind %q: %w", b.index, err)
	}
	failures := resp.BulkItemFailures()
	if failures == nil {
		return nil
	}
	for _, item := range failures.FailedItems {
		// The document holds a higher version, which is a later read of the
		// row than this one.
		if item.Status == http.StatusConflict {
			continue
		}
		id := ""
		if item.ID != nil {
			id = *item.ID
		}
		reason := item.Error.Type
		if item.Error.Reason != nil {
			reason += ": " + *item.Error.Reason
		}
		err := fmt.Errorf("opensearchbackend: index %s in %q: status %d: %s", id, item.Index, item.Status, reason)
		if item.Error.Type == unmappedFieldType {
			return &unmappedFieldError{err: err}
		}
		return err
	}
	return nil
}

// encodeDocument writes the bulk action that puts doc into index, the index of
// locale, and the source it puts there.
func encodeDocument(encoder *json.Encoder, index, locale string, doc Document) error {
	action := bulkAction{
		Index:       index,
		ID:          documentID(doc.Kind, doc.ID),
		Routing:     doc.TenantID.String(),
		Version:     doc.Version,
		VersionType: versionType,
	}
	source := documentSource{
		Kind:     doc.Kind,
		TenantID: doc.TenantID.String(),
		EntityID: doc.ID.String(),
		Surfaces: []string{},
	}
	if len(doc.Surfaces) > 0 {
		source.Surfaces = doc.Surfaces
		source.Title, source.Synopsis = doc.text(locale)
		source.Name = doc.Name
		source.CreatorNames = doc.CreatorNames
		if !doc.PublishedAt.IsZero() {
			at := doc.PublishedAt.UTC()
			source.PublishedAt = &at
		}
		source.GenrePublicIDs = doc.GenrePublicIDs
		source.TagSlugs = doc.TagSlugs
		source.Status = doc.Status
		source.ScheduleWeekdays = doc.ScheduleWeekdays
		source.FreeEpisodeSurfaces = doc.FreeEpisodeSurfaces
		if len(doc.LatestEpisodeAt) > 0 {
			source.LatestEpisodeAt = make(map[string]time.Time, len(doc.LatestEpisodeAt))
			for surface, at := range doc.LatestEpisodeAt {
				source.LatestEpisodeAt[surface] = at.UTC()
			}
		}
	}
	if err := encoder.Encode(map[string]bulkAction{"index": action}); err != nil {
		return fmt.Errorf("opensearchbackend: encode index: %w", err)
	}
	if err := encoder.Encode(source); err != nil {
		return fmt.Errorf("opensearchbackend: encode document: %w", err)
	}
	return nil
}

// DeleteTenant removes every document of the tenant tenantID names from each
// language's index, tombstones included, and returns once a search can no
// longer find them. An index that does not exist holds none of them, so it is
// passed over rather than refused.
//
// Each index is refreshed first: a delete by query matches only what a search
// can see, and a write [Backend.PutAll] made without waiting for a refresh is
// not visible until the next one, so it would be left behind.
//
// A write that lands after it — an index update the worker was sending when
// the tenant's rows were deleted — puts its document back, so the caller
// deletes the rows such writes are made from first, and waits for the writes
// that read them before then.
func (b *Backend) DeleteTenant(ctx context.Context, tenantID uuid.UUID) error {
	body, err := json.Marshal(map[string]any{
		"query": map[string]any{"term": map[string]any{"tenant_id": tenantID.String()}},
	})
	if err != nil {
		return fmt.Errorf("opensearchbackend: encode the tenant's delete: %w", err)
	}
	ignoreUnavailable := true
	for _, t := range b.targets() {
		if _, err := b.client.Indices.Refresh(ctx, &opensearchapi.IndicesRefreshReq{
			Indices: []string{t.alias},
			Params:  &opensearchapi.IndicesRefreshParams{IgnoreUnavailable: &ignoreUnavailable},
		}); err != nil {
			return fmt.Errorf("opensearchbackend: refresh %q before deleting the tenant's documents: %w", t.alias, err)
		}
		if _, err := b.client.DeleteByQuery(ctx, &opensearchapi.DeleteByQueryReq{
			Indices:    []string{t.alias},
			BodyReader: bytes.NewReader(body),
			Params: &opensearchapi.DeleteByQueryParams{
				Conflicts:         opensearchapi.ConflictsProceed,
				IgnoreUnavailable: &ignoreUnavailable,
				Refresh:           "true",
				Routing:           []string{tenantID.String()},
			},
		}); err != nil {
			return fmt.Errorf("opensearchbackend: delete the tenant's documents from %q: %w", t.alias, err)
		}
	}
	return nil
}
