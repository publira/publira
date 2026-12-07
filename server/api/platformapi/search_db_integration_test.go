package platformapi

import (
	"context"
	"log/slog"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/catalogsearch/opensearchbackend"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformsearch"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// recordingProbe answers with the probe it was given and keeps the
// configuration it was asked about.
type recordingProbe struct {
	probe opensearchbackend.Probe
	err   error
	asked []opensearchbackend.Config
}

func (r *recordingProbe) Probe(_ context.Context, cfg opensearchbackend.Config) (opensearchbackend.Probe, error) {
	r.asked = append(r.asked, cfg)
	return r.probe, r.err
}

func completeOpenSearch() opensearchbackend.Probe {
	return opensearchbackend.Probe{
		Product:       opensearchbackend.ProductOpenSearch,
		Version:       "3.9.0",
		Plugins:       []string{"analysis-icu", "analysis-nori"},
		PluginsListed: true,
	}
}

func newSearchClient(t *testing.T, probe *recordingProbe) (
	publirasplatformv1connect.PlatformSearchSettingsServiceClient,
	*testutil.PostgresEnv,
	testutil.PlatformOperator,
) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)

	api := newAPI(db, dbmodels.New(db), slog.Default(), storageTestEncryptor(t), nil, testutil.TokenManager(), nil, openMailGuard(), nil)
	api.server.searchProbe = probe.Probe
	ts := httptest.NewServer(handlerFromServer(api.server))
	t.Cleanup(ts.Close)

	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	return publirasplatformv1connect.NewPlatformSearchSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))), pg, operator
}

func searchUpdateRequest(revision int64) *publirasplatformv1.UpdatePlatformSearchSettingsRequest {
	return &publirasplatformv1.UpdatePlatformSearchSettingsRequest{
		Engine:             publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
		Url:                "https://search.example.com",
		Username:           "publira",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
		Password:           "the-search-password",
		ExpectedRevision:   revision,
	}
}

func updateSearchSettings(
	client publirasplatformv1connect.PlatformSearchSettingsServiceClient,
	operator testutil.PlatformOperator,
	req *publirasplatformv1.UpdatePlatformSearchSettingsRequest,
) (*publirasplatformv1.PlatformSearchSettings, error) {
	resp, err := client.UpdatePlatformSearchSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), req)
	if err != nil {
		return nil, err
	}
	return resp.GetSettings(), nil
}

// An installation that has saved nothing searches on SQL, which the read says
// at revision zero rather than by failing.
func TestDBGetPlatformSearchSettingsAnswersTheSQLEngine(t *testing.T) {
	t.Parallel()

	client, _, operator := newSearchClient(t, &recordingProbe{probe: completeOpenSearch()})

	resp, err := client.GetPlatformSearchSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformSearchSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSearchSettings: %v", err)
	}
	settings := resp.GetSettings()
	if settings.GetRevision() != 0 || settings.GetEngine() != publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_SQL {
		t.Fatalf("settings = %+v, want sql at revision zero", settings)
	}
	if settings.GetServing().GetEngine() != publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_SQL ||
		settings.GetBuildState() != publirasplatformv1.PlatformSearchBuildState_PLATFORM_SEARCH_BUILD_STATE_SERVING {
		t.Fatalf("settings = %+v, want the search serving from sql", settings)
	}
}

// A save of an engine the search has not used reports the build it is waiting
// on, keeps the password out of the answer and out of the row in the clear, and
// files its audit entry.
func TestDBUpdatePlatformSearchSettingsSavesAndReportsTheBuildDue(t *testing.T) {
	t.Parallel()

	client, pg, operator := newSearchClient(t, &recordingProbe{probe: completeOpenSearch()})

	saved, err := updateSearchSettings(client, operator, searchUpdateRequest(0))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}
	if saved.GetRevision() != 1 || saved.GetIndex() != opensearchbackend.DefaultIndex || !saved.GetHasPassword() {
		t.Fatalf("saved = %+v, want revision 1 on the default alias with a password", saved)
	}
	if saved.GetBuildState() != publirasplatformv1.PlatformSearchBuildState_PLATFORM_SEARCH_BUILD_STATE_BUILDING ||
		saved.GetServing().GetEngine() != publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_SQL {
		t.Fatalf("saved = %+v, want a build due and the search still on sql", saved)
	}

	var ciphertext string
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT password_encrypted FROM platform_search_config`).Scan(&ciphertext); err != nil {
		t.Fatalf("read the stored password: %v", err)
	}
	if !secretcrypto.IsEncryptedEnvelope(ciphertext) {
		t.Fatalf("the stored password is %q, want an encrypted envelope", ciphertext)
	}
	if got := countAuditActions(t, pg, "platform_search_settings_updated"); got != 1 {
		t.Fatalf("audit entries = %d, want 1", got)
	}

	// A failed build is reported with what went wrong.
	if _, err := dbmodels.New(pg.OpenContentStatsDB(t)).RecordPlatformSearchBuildFailure(context.Background(), dbmodels.RecordPlatformSearchBuildFailureParams{
		BuildError: "unknown tokenizer type [kuromoji_tokenizer]",
		Revision:   1,
	}); err != nil {
		t.Fatalf("record a failed build: %v", err)
	}
	resp, err := client.GetPlatformSearchSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformSearchSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSearchSettings: %v", err)
	}
	got := resp.GetSettings()
	if got.GetBuildState() != publirasplatformv1.PlatformSearchBuildState_PLATFORM_SEARCH_BUILD_STATE_FAILED ||
		!strings.Contains(got.GetBuildFailure().GetError(), "kuromoji_tokenizer") || got.GetBuildFailure().GetFailedAt() == "" {
		t.Fatalf("settings = %+v, want the failed build reported", got)
	}
}

// An engine the server does not know is refused on save, naming every engine
// it does, and so is a save based on a revision the row has moved past.
func TestDBUpdatePlatformSearchSettingsRefusesAnUnknownEngineAndAStaleRevision(t *testing.T) {
	t.Parallel()

	client, _, operator := newSearchClient(t, &recordingProbe{probe: completeOpenSearch()})

	unknown := searchUpdateRequest(0)
	unknown.Engine = publirasplatformv1.PlatformSearchEngine(99)
	_, err := updateSearchSettings(client, operator, unknown)
	assertFieldViolation(t, err, platformsearch.FieldEngine)
	if !strings.Contains(err.Error(), "sql, opensearch, elasticsearch") {
		t.Fatalf("error = %v, want every engine named", err)
	}

	if _, err := updateSearchSettings(client, operator, searchUpdateRequest(0)); err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}
	stale := searchUpdateRequest(0)
	stale.Url = "https://other.example.com"
	if _, err := updateSearchSettings(client, operator, stale); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("save at a stale revision = %v, want failed_precondition", err)
	}

	http := searchUpdateRequest(1)
	http.Url = "http://search.example.com"
	_, err = updateSearchSettings(client, operator, http)
	assertFieldViolation(t, err, platformsearch.FieldUsername)
}

// The test asks the engine the request names with the password the request
// states, or with the stored one when it states none and names the URL and the
// username that password was saved for, and reports what it found.
func TestDBTestPlatformSearchConnectionUsesTheStoredPassword(t *testing.T) {
	t.Parallel()

	probe := &recordingProbe{probe: completeOpenSearch()}
	client, pg, operator := newSearchClient(t, probe)
	if _, err := updateSearchSettings(client, operator, searchUpdateRequest(0)); err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}

	resp, err := client.TestPlatformSearchConnection(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.TestPlatformSearchConnectionRequest{
		Engine:             publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
		Url:                "https://search.example.com",
		Username:           "publira",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
	})
	if err != nil {
		t.Fatalf("TestPlatformSearchConnection: %v", err)
	}
	if !resp.GetSucceeded() || resp.GetProduct() != opensearchbackend.ProductOpenSearch || !resp.GetPluginsListed() || !slices.Equal(resp.GetPlugins(), []string{"analysis-icu", "analysis-nori"}) {
		t.Fatalf("response = %+v, want OpenSearch with its plugins", resp)
	}
	if len(probe.asked) != 1 || probe.asked[0].Password != "the-search-password" || probe.asked[0].Username != "publira" {
		t.Fatalf("asked = %v, want the stored credential", probe.asked)
	}

	// An engine that will not list its plugins to this user is still the
	// engine it said it was.
	probe.probe.Plugins, probe.probe.PluginsListed = nil, false
	resp, err = client.TestPlatformSearchConnection(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.TestPlatformSearchConnectionRequest{
		Engine: publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
		Url:    "http://search.example.com",
	})
	if err != nil {
		t.Fatalf("TestPlatformSearchConnection: %v", err)
	}
	if !resp.GetSucceeded() || resp.GetReason() != "" || resp.GetPluginsListed() || len(resp.GetPlugins()) != 0 {
		t.Fatalf("response = %+v, want the test passed with the plugins not listed", resp)
	}
	if got := countAuditActions(t, pg, "platform_search_connection_tested"); got != 2 {
		t.Fatalf("audit entries = %d, want one per test", got)
	}
}

// The stored password goes only to the URL and the username it was saved for:
// a test that names another one and states no password of its own is refused
// on the password, and no engine is asked.
func TestDBTestPlatformSearchConnectionKeepsTheStoredPasswordToItsEngine(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		url      string
		username string
	}{
		{name: "another URL", url: "https://search.elsewhere.example", username: "publira"},
		{name: "another username", url: "https://search.example.com", username: "someone-else"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			probe := &recordingProbe{probe: completeOpenSearch()}
			client, pg, operator := newSearchClient(t, probe)
			if _, err := updateSearchSettings(client, operator, searchUpdateRequest(0)); err != nil {
				t.Fatalf("UpdatePlatformSearchSettings: %v", err)
			}
			probe.asked = nil

			for _, mode := range []publirasplatformv1.SecretUpdateMode{
				publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNSPECIFIED,
				publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
			} {
				_, err := client.TestPlatformSearchConnection(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.TestPlatformSearchConnectionRequest{
					Engine:             publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
					Url:                tc.url,
					Username:           tc.username,
					PasswordUpdateMode: mode,
				})
				if connect.CodeOf(err) != connect.CodeInvalidArgument {
					t.Fatalf("TestPlatformSearchConnection(%v) = %v, want invalid_argument", mode, err)
				}
				assertFieldViolation(t, err, platformsearch.FieldPassword)
			}
			if len(probe.asked) != 0 {
				t.Fatalf("asked = %v, want no engine asked", probe.asked)
			}

			// The same destination with its password stated is tested.
			if _, err := client.TestPlatformSearchConnection(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.TestPlatformSearchConnectionRequest{
				Engine:             publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
				Url:                tc.url,
				Username:           tc.username,
				PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
				Password:           "a-password-of-its-own",
			}); err != nil {
				t.Fatalf("TestPlatformSearchConnection(replace): %v", err)
			}
			if len(probe.asked) != 1 || probe.asked[0].Password != "a-password-of-its-own" {
				t.Fatalf("asked = %v, want only the stated password", probe.asked)
			}
			if got := countAuditActions(t, pg, "platform_search_connection_tested"); got != 1 {
				t.Fatalf("audit entries = %d, want one for the test that ran", got)
			}
		})
	}
}

func countAuditActions(t *testing.T, pg *testutil.PostgresEnv, action string) int {
	t.Helper()
	var n int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM platform_audit_logs WHERE action = $1`, action).Scan(&n); err != nil {
		t.Fatalf("count audit entries: %v", err)
	}
	return n
}

// Elasticsearch is offered wherever the engine is chosen, so the API saves it
// and answers it back as the value it was saved as.
func TestDBUpdatePlatformSearchSettingsSavesElasticsearch(t *testing.T) {
	t.Parallel()

	client, _, operator := newSearchClient(t, &recordingProbe{probe: completeOpenSearch()})

	req := searchUpdateRequest(0)
	req.Engine = publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_ELASTICSEARCH
	saved, err := updateSearchSettings(client, operator, req)
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}
	if saved.GetEngine() != publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_ELASTICSEARCH ||
		saved.GetBuildState() != publirasplatformv1.PlatformSearchBuildState_PLATFORM_SEARCH_BUILD_STATE_BUILDING {
		t.Fatalf("saved = %+v, want elasticsearch with its build due", saved)
	}
}

// The read answers the analysis an engine with an index builds it with, the
// default until one is saved, and a save that says nothing about it keeps it.
// A definition the engine refuses, or one missing a role, is refused on the
// field analysis with nothing saved.
func TestDBUpdatePlatformSearchSettingsSavesAndRefusesAnAnalysis(t *testing.T) {
	client, pg, operator := newSearchClient(t, &recordingProbe{probe: completeOpenSearch()})
	engine := testutil.StartOpenSearch(t)

	get := func() *publirasplatformv1.PlatformSearchSettings {
		t.Helper()
		resp, err := client.GetPlatformSearchSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformSearchSettingsRequest{})
		if err != nil {
			t.Fatalf("GetPlatformSearchSettings: %v", err)
		}
		return resp.GetSettings()
	}
	if settings := get(); settings.GetAnalysis() != "" || settings.GetDefaultAnalysis() {
		t.Fatalf("settings on sql = %+v, want no analysis", settings)
	}

	alias := "catalog-api-test-" + strings.ToLower(t.Name())
	request := func(revision int64) *publirasplatformv1.UpdatePlatformSearchSettingsRequest {
		return &publirasplatformv1.UpdatePlatformSearchSettingsRequest{
			Engine:           publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
			Url:              engine.URL,
			Index:            alias,
			ExpectedRevision: revision,
		}
	}
	saved, err := updateSearchSettings(client, operator, request(0))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}
	if saved.GetAnalysis() != string(opensearchbackend.DefaultAnalysis()) || !saved.GetDefaultAnalysis() {
		t.Fatalf("saved = %+v, want the default analysis", saved)
	}

	for name, analysis := range map[string]string{
		"refused by the engine": `{"analyzer":{"written_form":{"type":"custom","tokenizer":"no_such_tokenizer"},"alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`,
		"missing a role":        `{"analyzer":{"written_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom"}}}`,
		"not JSON":              `{`,
	} {
		req := request(saved.GetRevision())
		req.AnalysisUpdateMode = publirasplatformv1.PlatformSearchAnalysisUpdateMode_PLATFORM_SEARCH_ANALYSIS_UPDATE_MODE_REPLACE
		req.Analysis = analysis
		_, err := updateSearchSettings(client, operator, req)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("%s: UpdatePlatformSearchSettings = %v, want invalid_argument", name, err)
		}
		assertFieldViolation(t, err, platformsearch.FieldAnalysis)
	}
	if settings := get(); settings.GetRevision() != saved.GetRevision() || !settings.GetDefaultAnalysis() {
		t.Fatalf("settings = %+v, want revision %d on the default analysis", settings, saved.GetRevision())
	}

	analysis := `{"analyzer":{"written_form":{"type":"standard"},"alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`
	req := request(saved.GetRevision())
	req.AnalysisUpdateMode = publirasplatformv1.PlatformSearchAnalysisUpdateMode_PLATFORM_SEARCH_ANALYSIS_UPDATE_MODE_REPLACE
	req.Analysis = analysis
	replaced, err := updateSearchSettings(client, operator, req)
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings with an analysis: %v", err)
	}
	if replaced.GetDefaultAnalysis() || !strings.Contains(replaced.GetAnalysis(), `"standard"`) {
		t.Fatalf("replaced = %+v, want the saved analysis", replaced)
	}
	if got := countAuditActions(t, pg, "platform_search_settings_updated"); got != 2 {
		t.Fatalf("audit entries = %d, want 2", got)
	}

	// The Platform Console's form sends no analysis, which keeps it.
	kept, err := updateSearchSettings(client, operator, request(replaced.GetRevision()))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings without an analysis: %v", err)
	}
	if kept.GetRevision() != replaced.GetRevision() || kept.GetAnalysis() != replaced.GetAnalysis() {
		t.Fatalf("kept = %+v, want revision %d and the saved analysis", kept, replaced.GetRevision())
	}

	req = request(kept.GetRevision())
	req.AnalysisUpdateMode = publirasplatformv1.PlatformSearchAnalysisUpdateMode_PLATFORM_SEARCH_ANALYSIS_UPDATE_MODE_DEFAULT
	reset, err := updateSearchSettings(client, operator, req)
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings back to the default: %v", err)
	}
	if !reset.GetDefaultAnalysis() || reset.GetRevision() != kept.GetRevision()+1 {
		t.Fatalf("reset = %+v, want the default analysis at the next revision", reset)
	}
}

// A definition given for one language is answered beside the shared one, a
// request that names no language keeps it, and one the engine refuses is
// refused on the change that gave it, with a message naming its language.
func TestDBUpdatePlatformSearchSettingsSavesAndRefusesALanguagesAnalysis(t *testing.T) {
	client, _, operator := newSearchClient(t, &recordingProbe{probe: completeOpenSearch()})
	engine := testutil.StartOpenSearch(t)

	alias := "catalog-api-test-" + strings.ToLower(t.Name())
	request := func(revision int64, updates ...*publirasplatformv1.PlatformSearchLocaleAnalysisUpdate) *publirasplatformv1.UpdatePlatformSearchSettingsRequest {
		return &publirasplatformv1.UpdatePlatformSearchSettingsRequest{
			Engine:           publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
			Url:              engine.URL,
			Index:            alias,
			ExpectedRevision: revision,
			LocaleAnalyses:   updates,
		}
	}
	replace := func(locale, analysis string) *publirasplatformv1.PlatformSearchLocaleAnalysisUpdate {
		return &publirasplatformv1.PlatformSearchLocaleAnalysisUpdate{
			Locale:   locale,
			Mode:     publirasplatformv1.PlatformSearchLocaleAnalysisUpdateMode_PLATFORM_SEARCH_LOCALE_ANALYSIS_UPDATE_MODE_REPLACE,
			Analysis: analysis,
		}
	}
	saved, err := updateSearchSettings(client, operator, request(0))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}
	if len(saved.GetLocaleAnalyses()) != 0 {
		t.Fatalf("saved = %+v, want no language with an analysis of its own", saved)
	}

	english := `{"analyzer":{"written_form":{"type":"standard"},"alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`
	refused := `{"analyzer":{"written_form":{"type":"custom","tokenizer":"no_such_tokenizer"},"alternate_form":{"type":"standard"}},"normalizer":{"exact_match":{"type":"custom","filter":["lowercase"]}}}`
	_, err = updateSearchSettings(client, operator, request(saved.GetRevision(), replace("en", english), replace("ko", refused)))
	if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "ko: ") || !strings.Contains(err.Error(), "no_such_tokenizer") {
		t.Fatalf("UpdatePlatformSearchSettings with a refused definition = %v, want invalid_argument naming ko and the engine's reason", err)
	}
	assertFieldViolation(t, err, "locale_analyses[1].analysis")
	_, err = updateSearchSettings(client, operator, request(saved.GetRevision(), replace("fr", english)))
	assertFieldViolation(t, err, "locale_analyses[0].locale")

	replaced, err := updateSearchSettings(client, operator, request(saved.GetRevision(), replace("en", english)))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings with a language's analysis: %v", err)
	}
	own := replaced.GetLocaleAnalyses()
	if len(own) != 1 || own[0].GetLocale() != "en" || !strings.Contains(own[0].GetAnalysis(), `"standard"`) {
		t.Fatalf("locale analyses = %v, want en's own", own)
	}
	if !replaced.GetDefaultAnalysis() || replaced.GetBuildState() != publirasplatformv1.PlatformSearchBuildState_PLATFORM_SEARCH_BUILD_STATE_BUILDING {
		t.Fatalf("replaced = %+v, want the default shared analysis and a build due", replaced)
	}

	// A client that knows only the shared analysis sends no language, which
	// keeps them.
	kept, err := updateSearchSettings(client, operator, request(replaced.GetRevision()))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings without a language: %v", err)
	}
	if kept.GetRevision() != replaced.GetRevision() || len(kept.GetLocaleAnalyses()) != 1 {
		t.Fatalf("kept = %+v, want revision %d and en's analysis", kept, replaced.GetRevision())
	}

	shared, err := updateSearchSettings(client, operator, request(kept.GetRevision(), &publirasplatformv1.PlatformSearchLocaleAnalysisUpdate{
		Locale: "en",
		Mode:   publirasplatformv1.PlatformSearchLocaleAnalysisUpdateMode_PLATFORM_SEARCH_LOCALE_ANALYSIS_UPDATE_MODE_SHARED,
	}))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings back to the shared analysis: %v", err)
	}
	if len(shared.GetLocaleAnalyses()) != 0 || shared.GetRevision() != kept.GetRevision()+1 {
		t.Fatalf("shared = %+v, want no language's own analysis at the next revision", shared)
	}
}

// platform_auditor reads the search settings but neither saves them nor tests
// a connection with them: the stored configuration stays as it was, and no
// engine is asked.
func TestDBPlatformAuditorCannotSaveOrTestTheSearchSettings(t *testing.T) {
	t.Parallel()

	probe := &recordingProbe{probe: completeOpenSearch()}
	client, pg, operator := newSearchClient(t, probe)
	saved, err := updateSearchSettings(client, operator, searchUpdateRequest(0))
	if err != nil {
		t.Fatalf("UpdatePlatformSearchSettings: %v", err)
	}
	asked := len(probe.asked)
	auditor := pg.SeedPlatformAuditor(t, "PLATAUDIT01", "auditor@example.com", "Platform Auditor")
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor))

	read, err := client.GetPlatformSearchSettings(ctx, &publirasplatformv1.GetPlatformSearchSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSearchSettings as the auditor: %v", err)
	}
	if read.GetSettings().GetRevision() != saved.GetRevision() {
		t.Fatalf("auditor read revision = %d, want %d", read.GetSettings().GetRevision(), saved.GetRevision())
	}
	change := searchUpdateRequest(saved.GetRevision())
	change.Url = "https://another-search.example.com"
	if _, err := updateSearchSettings(client, auditor, change); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("UpdatePlatformSearchSettings as the auditor code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.TestPlatformSearchConnection(ctx, &publirasplatformv1.TestPlatformSearchConnectionRequest{
		Engine:             publirasplatformv1.PlatformSearchEngine_PLATFORM_SEARCH_ENGINE_OPENSEARCH,
		Url:                "https://search.example.com",
		Username:           "publira",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("TestPlatformSearchConnection as the auditor code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}

	after, err := client.GetPlatformSearchSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformSearchSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSearchSettings: %v", err)
	}
	if after.GetSettings().GetRevision() != saved.GetRevision() || after.GetSettings().GetUrl() != saved.GetUrl() {
		t.Fatalf("settings = %+v, want the operator's save unchanged", after.GetSettings())
	}
	if len(probe.asked) != asked {
		t.Fatalf("engine asked %d times, want %d", len(probe.asked), asked)
	}
	if got := countAuditActions(t, pg, "platform_search_settings_updated"); got != 1 {
		t.Fatalf("platform_search_settings_updated audit rows = %d, want the operator's one", got)
	}
	if got := countAuditActions(t, pg, "platform_search_connection_tested"); got != 0 {
		t.Fatalf("platform_search_connection_tested audit rows = %d, want 0", got)
	}
}
