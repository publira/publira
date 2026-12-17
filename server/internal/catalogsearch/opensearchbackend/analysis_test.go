package opensearchbackend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// japaneseAnalysis is a definition built on analysis-kuromoji and
// analysis-icu, whose alternate form is the reading: each token is replaced
// with its reading in katakana, the hiragana of a token the dictionary has no
// reading for is turned into katakana, and the result is indexed as
// overlapping pairs of characters, taken across neighbouring tokens too, since
// the dictionary splits a run of kana where it pleases.
const japaneseAnalysis = `{
  "tokenizer": {
    "ja_search": {"type": "kuromoji_tokenizer", "mode": "search"},
    "ja_normal": {"type": "kuromoji_tokenizer", "mode": "normal"}
  },
  "filter": {
    "ja_katakana_reading": {"type": "kuromoji_readingform", "use_romaji": false},
    "hiragana_to_katakana": {"type": "icu_transform", "id": "Hiragana-Katakana"},
    "reading_pairs": {"type": "shingle", "min_shingle_size": 2, "max_shingle_size": 2, "output_unigrams": true, "token_separator": ""},
    "reading_bigrams": {"type": "ngram", "min_gram": 2, "max_gram": 2}
  },
  "analyzer": {
    "written_form": {"type": "custom", "char_filter": ["icu_normalizer"], "tokenizer": "ja_search", "filter": ["cjk_width", "kuromoji_baseform"]},
    "alternate_form": {"type": "custom", "char_filter": ["icu_normalizer"], "tokenizer": "ja_normal", "filter": ["cjk_width", "ja_katakana_reading", "hiragana_to_katakana", "reading_pairs", "reading_bigrams"]}
  },
  "normalizer": {"exact_match": {"type": "custom", "filter": ["cjk_width", "icu_normalizer"]}}
}`

// koreanAnalysis is a definition built on analysis-nori, with the written form
// as its alternate form: Korean has no reading of its own to match a title by.
const koreanAnalysis = `{
  "analyzer": {
    "written_form": {"type": "custom", "tokenizer": "nori_tokenizer", "filter": ["nori_part_of_speech", "lowercase"]},
    "alternate_form": {"type": "custom", "tokenizer": "nori_tokenizer", "filter": ["nori_part_of_speech", "lowercase"]}
  },
  "normalizer": {"exact_match": {"type": "custom", "filter": ["lowercase"]}}
}`

// chineseAnalysis is a definition built on analysis-smartcn, the same way.
const chineseAnalysis = `{
  "analyzer": {
    "written_form": {"type": "custom", "tokenizer": "smartcn_tokenizer", "filter": ["lowercase"]},
    "alternate_form": {"type": "custom", "tokenizer": "smartcn_tokenizer", "filter": ["lowercase"]}
  },
  "normalizer": {"exact_match": {"type": "custom", "filter": ["lowercase"]}}
}`

func TestTheDefaultAnalysisDefinesEveryRole(t *testing.T) {
	t.Parallel()

	if _, err := ParseAnalysis(DefaultAnalysis()); err != nil {
		t.Fatalf("ParseAnalysis(default): %v", err)
	}
}

// A change to the default that leaves DefaultAnalysisVersion where it was
// would leave the indices built from the earlier default serving as if they
// were built from this one. Each version is recorded with the definition it
// names, as ParseAnalysis spells it; a changed default needs the next version
// and its own line here.
func TestTheDefaultAnalysisVersionNamesTheDefault(t *testing.T) {
	t.Parallel()

	versions := map[int]string{
		2: "e615e2c7add941205c7896aef43923818634bca0fb30be0ce8f57ff4147bfb40",
	}
	canonical, err := ParseAnalysis(DefaultAnalysis())
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(canonical))
	if got, want := hex.EncodeToString(sum[:]), versions[DefaultAnalysisVersion]; got != want {
		t.Fatalf("the default analysis hashes to %s, but version %d names %q: move DefaultAnalysisVersion on and record the new hash", got, DefaultAnalysisVersion, want)
	}
}

// Every analyzer and normalizer the mapping names is a role a definition has
// to define, so the list ParseAnalysis checks cannot fall behind the mapping.
func TestTheMappingRefersToTheRolesAlone(t *testing.T) {
	t.Parallel()

	var walk func(value any, names map[string]bool)
	walk = func(value any, names map[string]bool) {
		switch value := value.(type) {
		case map[string]any:
			for key, child := range value {
				if name, ok := child.(string); ok && (key == "analyzer" || key == "normalizer" || key == "search_analyzer") {
					names[key+" "+name] = true
				}
				walk(child, names)
			}
		case []any:
			for _, child := range value {
				walk(child, names)
			}
		}
	}
	var mapping any
	if err := json.Unmarshal(mappings, &mapping); err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	walk(mapping, names)
	want := map[string]bool{
		"analyzer " + AnalyzerWrittenForm:    true,
		"analyzer " + AnalyzerAlternateForm:  true,
		"normalizer " + NormalizerExactMatch: true,
	}
	if len(names) != len(want) {
		t.Fatalf("the mapping refers to %v, want %v", names, want)
	}
	for name := range names {
		if !want[name] {
			t.Fatalf("the mapping refers to %s, which is no role", name)
		}
	}
}

func TestParseAnalysisCompactsAndSortsADefinition(t *testing.T) {
	t.Parallel()

	got, err := ParseAnalysis([]byte(koreanAnalysis))
	if err != nil {
		t.Fatalf("ParseAnalysis: %v", err)
	}
	if strings.ContainsAny(got, "\n ") || !strings.HasPrefix(got, `{"analyzer":{"alternate_form":`) {
		t.Fatalf("ParseAnalysis = %s, want it compacted with its keys sorted", got)
	}
	again, err := ParseAnalysis([]byte(got))
	if err != nil || again != got {
		t.Fatalf("ParseAnalysis of its own answer = (%s, %v), want it unchanged", again, err)
	}
	withNumber, err := ParseAnalysis([]byte(`{"analyzer":{"written_form":{"max":12345678901234567890},"alternate_form":{}},"normalizer":{"exact_match":{}}}`))
	if err != nil || !strings.Contains(withNumber, "12345678901234567890") {
		t.Fatalf("ParseAnalysis = (%s, %v), want the number spelled as given", withNumber, err)
	}
}

func TestParseAnalysisRefusesADefinitionTheMappingCannotUse(t *testing.T) {
	t.Parallel()

	for name, test := range map[string]struct {
		raw  string
		want error
	}{
		"not JSON":           {raw: `{"analyzer":`, want: errAnalysisNotObject},
		"an array":           {raw: `[]`, want: errAnalysisNotObject},
		"null":               {raw: `null`, want: errAnalysisNotObject},
		"two values":         {raw: `{} {}`, want: errAnalysisNotObject},
		"the whole settings": {raw: `{"analysis":` + koreanAnalysis + `}`, want: &MissingRoleError{Section: "analyzer", Name: AnalyzerWrittenForm}},
		"no alternate form": {
			raw:  `{"analyzer":{"written_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom"}}}`,
			want: &MissingRoleError{Section: "analyzer", Name: AnalyzerAlternateForm},
		},
		"no exact match": {
			raw:  `{"analyzer":{"written_form":{"type":"standard"},"alternate_form":{"type":"standard"}}}`,
			want: &MissingRoleError{Section: "normalizer", Name: NormalizerExactMatch},
		},
		"a role that is not an object": {
			raw:  `{"analyzer":{"written_form":"standard","alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom"}}}`,
			want: &MissingRoleError{Section: "analyzer", Name: AnalyzerWrittenForm},
		},
		"too large": {raw: `{"x":"` + strings.Repeat("a", MaxAnalysisBytes) + `"}`, want: ErrAnalysisTooLarge},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, err := ParseAnalysis([]byte(test.raw))
			var missing *MissingRoleError
			if want, ok := test.want.(*MissingRoleError); ok {
				if !errors.As(err, &missing) || *missing != *want {
					t.Fatalf("ParseAnalysis error = %v, want %v", err, want)
				}
				return
			}
			if !errors.Is(err, test.want) {
				t.Fatalf("ParseAnalysis error = %v, want %v", err, test.want)
			}
		})
	}
}

func TestIndexDefinitionTakesTheAnalysisGivenOrTheDefault(t *testing.T) {
	t.Parallel()

	analysisOf := func(body []byte) string {
		t.Helper()
		var definition struct {
			Settings struct {
				Analysis json.RawMessage `json:"analysis"`
			} `json:"settings"`
			Aliases map[string]json.RawMessage `json:"aliases"`
		}
		if err := json.Unmarshal(body, &definition); err != nil {
			t.Fatal(err)
		}
		canonical, err := ParseAnalysis(definition.Settings.Analysis)
		if err != nil {
			t.Fatal(err)
		}
		return canonical
	}
	korean, err := ParseAnalysis([]byte(koreanAnalysis))
	if err != nil {
		t.Fatal(err)
	}
	defaultCanonical, err := ParseAnalysis(DefaultAnalysis())
	if err != nil {
		t.Fatal(err)
	}

	body, err := indexDefinition(korean, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := analysisOf(body); got != korean {
		t.Fatalf("analysis = %s, want %s", got, korean)
	}
	body, err = indexDefinition("", "catalog")
	if err != nil {
		t.Fatal(err)
	}
	if got := analysisOf(body); got != defaultCanonical {
		t.Fatalf("analysis = %s, want the default", got)
	}
	if !strings.Contains(string(body), `"aliases":{"catalog":{}}`) {
		t.Fatalf("definition %s names no alias catalog", body)
	}
}

func TestEngineReasonNamesEveryCause(t *testing.T) {
	t.Parallel()

	for name, test := range map[string]struct {
		answer string
		want   string
	}{
		"suppressed": {
			answer: `{"error":{"root_cause":[],"type":"illegal_argument_exception","reason":"Failed to build analyzers: [written_form]","suppressed":[{"type":"illegal_argument_exception","reason":"[written_form] failed to find tokenizer under name [x]","caused_by":{"type":"illegal_argument_exception","reason":"failed to find tokenizer under name [x]"}}]},"status":400}`,
			want:   "illegal_argument_exception: Failed to build analyzers: [written_form]; illegal_argument_exception: [written_form] failed to find tokenizer under name [x]; illegal_argument_exception: failed to find tokenizer under name [x]",
		},
		"caused by, repeated": {
			answer: `{"error":{"type":"a","reason":"b","caused_by":{"type":"a","reason":"b","caused_by":{"type":"c","reason":"d"}}}}`,
			want:   "a: b; c: d",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			if got, ok := engineReason([]byte(test.answer)); !ok || got != test.want {
				t.Fatalf("engineReason = %q, %t, want %q, true", got, ok, test.want)
			}
		})
	}
}

func TestEngineReasonRefusesAnAnswerThatIsNotAnEngineError(t *testing.T) {
	t.Parallel()

	for _, answer := range []string{" Bad Gateway\n", `{"message":"not found"}`, `{"error":null}`, ""} {
		if got, ok := engineReason([]byte(answer)); ok || got != "" {
			t.Fatalf("engineReason(%q) = %q, %t, want nothing", answer, got, ok)
		}
	}
}

// answeringServer answers a PUT with putStatus and putAnswer, and a DELETE
// with deleteStatus and deleteAnswer.
func answeringServer(t *testing.T, putStatus int, putAnswer string, deleteStatus int, deleteAnswer string) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPut:
			w.WriteHeader(putStatus)
			_, _ = w.Write([]byte(putAnswer))
		case http.MethodDelete:
			w.WriteHeader(deleteStatus)
			_, _ = w.Write([]byte(deleteAnswer))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func TestCheckAnalysisAcceptsWhatTheEngineCreatesAndDeletes(t *testing.T) {
	t.Parallel()

	url := answeringServer(t, http.StatusOK, `{"acknowledged":true}`, http.StatusOK, `{"acknowledged":true}`)
	if err := CheckAnalysis(context.Background(), Config{URL: url, Index: "catalog"}); err != nil {
		t.Fatalf("CheckAnalysis: %v", err)
	}
}

func TestCheckAnalysisReportsTheReasonInAnEngineError(t *testing.T) {
	t.Parallel()

	url := answeringServer(t, http.StatusBadRequest, `{"error":{"type":"illegal_argument_exception","reason":"failed to find tokenizer under name [x]"},"status":400}`, http.StatusOK, "")
	err := CheckAnalysis(context.Background(), Config{URL: url, Index: "catalog"})
	var refused *AnalysisRefusedError
	if !errors.As(err, &refused) || refused.Reason != "illegal_argument_exception: failed to find tokenizer under name [x]" {
		t.Fatalf("CheckAnalysis = %v, want the engine's refusal", err)
	}
}

// A rebuild starting between the create and the delete takes the scratch
// index for one a failed check left behind and deletes it first, which is no
// failure of the check.
func TestCheckAnalysisAcceptsAScratchIndexAlreadyDeleted(t *testing.T) {
	t.Parallel()

	url := answeringServer(t, http.StatusOK, `{"acknowledged":true}`, http.StatusNotFound, `{"error":{"type":"index_not_found_exception","reason":"no such index [catalog-analysis-check-0123456789abcdef]"},"status":404}`)
	if err := CheckAnalysis(context.Background(), Config{URL: url, Index: "catalog"}); err != nil {
		t.Fatalf("CheckAnalysis: %v", err)
	}
}

// An answer that is not an engine's error says nothing about the definition,
// so it is no refusal, and nothing of it is passed on.
func TestCheckAnalysisLeavesOutAnAnswerThatIsNotAnEngineError(t *testing.T) {
	t.Parallel()

	const body = "<html>a page a host that is no engine answers with</html>"
	for name, url := range map[string]string{
		"create": answeringServer(t, http.StatusNotFound, body, http.StatusOK, ""),
		"delete": answeringServer(t, http.StatusOK, `{"acknowledged":true}`, http.StatusNotFound, body),
	} {
		err := CheckAnalysis(context.Background(), Config{URL: url, Index: "catalog"})
		var refused *AnalysisRefusedError
		if err == nil || errors.As(err, &refused) || strings.Contains(err.Error(), "<html>") || !strings.Contains(err.Error(), "404") {
			t.Fatalf("CheckAnalysis answered on %s with a page = %v, want an error naming the status alone", name, err)
		}
	}
}

// endlessServer answers every request with status and a body that does not
// end until the client stops reading it.
func endlessServer(t *testing.T, status int) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		chunk := []byte(`{"error":{"type":"x","reason":"` + strings.Repeat("y", 4096))
		for {
			if _, err := w.Write(chunk); err != nil {
				return
			}
		}
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func TestCheckAnalysisReadsNoMoreThanItsBoundOfAnAnswer(t *testing.T) {
	t.Parallel()

	err := CheckAnalysis(context.Background(), Config{URL: endlessServer(t, http.StatusBadRequest), Index: "catalog"})
	var refused *AnalysisRefusedError
	if !errors.Is(err, errAnswerTooLarge) || errors.As(err, &refused) {
		t.Fatalf("CheckAnalysis = %v, want errAnswerTooLarge", err)
	}
}
