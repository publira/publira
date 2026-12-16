package opensearchbackend

import (
	"bytes"
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"

	"github.com/opensearch-project/opensearch-go/v5/opensearchapi"
)

// The names the mapping refers to, which every analysis definition has to
// define. Each names the role it plays rather than a language, so a definition
// written for another language fills the same mapping.
const (
	// AnalyzerWrittenForm analyzes the title, the name, and the synopsis as
	// they are written.
	AnalyzerWrittenForm = "written_form"
	// AnalyzerAlternateForm analyzes the alternate form a query may be typed
	// in: the title's and the name's reading sub-fields, and the reading an
	// administrator entered. A definition with no alternate form for its
	// language makes it the written form again.
	AnalyzerAlternateForm = "alternate_form"
	// NormalizerExactMatch normalizes the keyword sub-fields, the exact match
	// and the sort key of a ranked search.
	NormalizerExactMatch = "exact_match"
)

// MaxAnalysisBytes bounds a definition as it is given. The default is under
// 2 KiB; the bound leaves room for a user dictionary written inline.
const MaxAnalysisBytes = 64 << 10

// defaultAnalysis is the settings.analysis of the catalog index when the
// platform has saved none. It is built only on what OpenSearch and
// Elasticsearch ship without a plugin, so an engine from either official image
// builds the index of every language with it.
//
// The written form splits Latin text into words, as the standard tokenizer
// does in every language, and indexes a run of Han, Hiragana, Katakana, or
// Hangul as overlapping pairs of characters, which is how a query finds a
// title written without spaces by a part of it. cjk_width makes full-width
// Latin and half-width kana the same token as their usual forms, and lowercase
// makes case no difference.
//
// Without a plugin that knows a language there is no other form of it to
// match, such as a reading, so the alternate form is the written form again,
// and an entered reading is found when it is typed the way it was entered.
//
// The exact match is normalized the way the text is, so neither it nor the
// order of the hits of one score depends on case or width.
//
//go:embed analysis.json
var defaultAnalysis []byte

// DefaultAnalysisVersion names the definition [DefaultAnalysis] answers. The
// serving configuration records the version its indices were built with, and
// one built with another has a build due, so a release that changes the
// default rebuilds the indices built from it without anyone saving anything.
// Move it on with every change to analysis.json; a test holds the two
// together.
const DefaultAnalysisVersion = 2

// DefaultAnalysis is the definition an index is built with when the platform
// has saved none, as JSON.
func DefaultAnalysis() []byte {
	return bytes.Clone(defaultAnalysis)
}

// ErrAnalysisTooLarge refuses a definition over MaxAnalysisBytes.
var ErrAnalysisTooLarge = fmt.Errorf("the analysis definition is larger than %d KiB", MaxAnalysisBytes>>10)

// errAnalysisNotObject refuses a definition that is not one JSON object.
var errAnalysisNotObject = errors.New("the analysis definition is not a JSON object")

// MissingRoleError refuses a definition that does not define one of the names
// the mapping refers to.
type MissingRoleError struct {
	// Section is "analyzer" or "normalizer".
	Section string
	Name    string
}

func (e *MissingRoleError) Error() string {
	return fmt.Sprintf("the analysis definition defines no %s %q, which the catalog mapping refers to", e.Section, e.Name)
}

// ParseAnalysis reads a definition of the index's settings.analysis, refusing
// one that is too large, is not a JSON object, or does not define every role,
// and answers it compacted with its keys sorted, so two spellings of one
// definition compare equal. Whether the engine accepts what each role is made
// of is for [CheckAnalysis] to find out.
func ParseAnalysis(raw []byte) (string, error) {
	if len(raw) > MaxAnalysisBytes {
		return "", ErrAnalysisTooLarge
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	// Numbers are kept as they are written: a float64 would round a large
	// integer and spell another.
	decoder.UseNumber()
	var analysis map[string]any
	if err := decoder.Decode(&analysis); err != nil || analysis == nil {
		return "", errAnalysisNotObject
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return "", errAnalysisNotObject
	}
	for _, role := range []MissingRoleError{
		{Section: "analyzer", Name: AnalyzerWrittenForm},
		{Section: "analyzer", Name: AnalyzerAlternateForm},
		{Section: "normalizer", Name: NormalizerExactMatch},
	} {
		section, _ := analysis[role.Section].(map[string]any)
		if _, ok := section[role.Name].(map[string]any); !ok {
			return "", &role
		}
	}
	canonical, err := json.Marshal(analysis)
	if err != nil {
		return "", fmt.Errorf("opensearchbackend: encode the analysis definition: %w", err)
	}
	return string(canonical), nil
}

// mappings is the mapping of the catalog index. The searches name its fields
// and the documents are written to it, so it is the code's alone; what a
// platform may replace is the analysis it refers to.
//
//go:embed mappings.json
var mappings []byte

// indexDefinition is the body that creates a catalog index with analysis, or
// with the default where analysis is empty, and behind alias where one is
// given.
func indexDefinition(analysis, alias string) ([]byte, error) {
	settings := json.RawMessage(defaultAnalysis)
	if analysis != "" {
		settings = json.RawMessage(analysis)
	}
	definition := map[string]any{
		"settings": map[string]any{"analysis": settings},
		"mappings": json.RawMessage(mappings),
	}
	if alias != "" {
		definition["aliases"] = map[string]any{alias: map[string]any{}}
	}
	body, err := json.Marshal(definition)
	if err != nil {
		return nil, fmt.Errorf("opensearchbackend: encode index definition: %w", err)
	}
	return body, nil
}

// AnalysisRefusedError is a definition the engine refused to create an index
// with, carrying the engine's reason.
type AnalysisRefusedError struct {
	Reason string
}

func (e *AnalysisRefusedError) Error() string {
	return "the search engine refused the analysis definition: " + e.Reason
}

// scratchIndexInfix names the index CheckAnalysis creates after the alias, so
// it sits beside the catalog's own indices, and the start of a rebuild deletes
// one whose own delete failed together with the indices earlier builds left
// behind.
const scratchIndexInfix = "-analysis-check-"

// scratchSuffixBytes is how many random bytes follow scratchIndexInfix, in
// hexadecimal, so two checks at once never ask for the same index.
const scratchSuffixBytes = 8

// CheckAnalysis creates an empty index beside cfg's alias with cfg's analysis
// and the catalog mapping, and deletes it again, which is how a definition is
// found to be one the engine builds the catalog index from before anything
// depends on it. A refusal is an [*AnalysisRefusedError]; any other error is
// an engine that could not be asked.
func CheckAnalysis(ctx context.Context, cfg Config) error {
	client, err := newCheckClient(cfg)
	if err != nil {
		return err
	}
	body, err := indexDefinition(cfg.Analysis, "")
	if err != nil {
		return err
	}
	suffix := make([]byte, scratchSuffixBytes)
	_, _ = rand.Read(suffix)
	name := cfg.Index + scratchIndexInfix + hex.EncodeToString(suffix)

	// Sent as a plain request, so the whole answer is read: OpenSearch says
	// what is wrong with an analyzer in the suppressed errors beside the one
	// it names, which the client's error type leaves out.
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, "/"+name, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("opensearchbackend: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if err := checkAnswer(client, req, true); err != nil {
		return fmt.Errorf("opensearchbackend: create the scratch index %q: %w", name, err)
	}
	// Deleted with a plain request too, so an answer that is not the
	// engine's is left out of the error as the one before is. One already
	// gone was deleted by a rebuild starting meanwhile, which takes it for
	// one a failed check left behind.
	req, err = http.NewRequestWithContext(context.WithoutCancel(ctx), http.MethodDelete, "/"+name, nil)
	if err != nil {
		return fmt.Errorf("opensearchbackend: %w", err)
	}
	if err := checkAnswer(client, req, false); err != nil && !errors.Is(err, errIndexNotFound) {
		return fmt.Errorf("opensearchbackend: the analysis definition was accepted, but deleting the scratch index %q failed: %w", name, err)
	}
	return nil
}

// errIndexNotFound is the engine answering 404 to a request checkAnswer did
// not let it refuse.
var errIndexNotFound = errors.New("status 404")

// checkAnswer sends req. Where refusable, a 4xx the engine answers with an
// error of its own, other than one about the credentials, is an
// [*AnalysisRefusedError]. Any other answer that is not a 2xx is reported by
// its status, with the engine's reason only when the answer is an engine's
// error: a host that is not an engine answers with a body that is no reason
// for anything. An engine's 404 that is not refusable is [errIndexNotFound].
func checkAnswer(client *opensearchapi.Client, req *http.Request, refusable bool) error {
	resp, err := client.Client.Request(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close() //nolint:errcheck
	if resp.StatusCode/100 == 2 {
		return nil
	}
	answer, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("status %d: %w", resp.StatusCode, err)
	}
	reason, ok := engineReason(answer)
	switch {
	case !ok:
		return fmt.Errorf("status %d, with an answer that is not a search engine's error", resp.StatusCode)
	case refusable && resp.StatusCode/100 == 4 && resp.StatusCode != http.StatusUnauthorized && resp.StatusCode != http.StatusForbidden:
		return &AnalysisRefusedError{Reason: reason}
	case resp.StatusCode == http.StatusNotFound:
		return fmt.Errorf("%w: %s", errIndexNotFound, reason)
	default:
		return fmt.Errorf("status %d: %s", resp.StatusCode, reason)
	}
}

// engineError is an error the engine answers with, as much of it as says what
// went wrong.
type engineError struct {
	Type       string        `json:"type"`
	Reason     string        `json:"reason"`
	CausedBy   *engineError  `json:"caused_by"`
	Suppressed []engineError `json:"suppressed"`
}

// engineReason is every distinct reason in the error the engine answered:
// a refused definition often names the analyzer at the top and what is wrong
// with it underneath, in a cause or in a suppressed error. It reports false
// for an answer that is not such an error.
func engineReason(answer []byte) (string, bool) {
	var parsed struct {
		Error *engineError `json:"error"`
	}
	if err := json.Unmarshal(answer, &parsed); err != nil || parsed.Error == nil {
		return "", false
	}
	var reasons []string
	var collect func(e *engineError)
	collect = func(e *engineError) {
		for ; e != nil; e = e.CausedBy {
			reason := e.Type + ": " + e.Reason
			if !slices.Contains(reasons, reason) {
				reasons = append(reasons, reason)
			}
			for i := range e.Suppressed {
				collect(&e.Suppressed[i])
			}
		}
	}
	collect(parsed.Error)
	return strings.Join(reasons, "; "), true
}
