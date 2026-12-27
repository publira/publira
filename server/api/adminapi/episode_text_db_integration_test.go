package adminapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// novelText is a body of one heading and one paragraph for each of paragraphs.
func novelText(paragraphs ...string) *publiratypesv1.EpisodeText {
	text := &publiratypesv1.EpisodeText{Blocks: []*publiratypesv1.EpisodeTextBlock{{
		Block: &publiratypesv1.EpisodeTextBlock_Heading{Heading: &publiratypesv1.EpisodeTextHeading{Level: 1, Runs: []*publiratypesv1.EpisodeTextRun{{Text: "Chapter"}}}},
	}}}
	for _, paragraph := range paragraphs {
		text.Blocks = append(text.Blocks, &publiratypesv1.EpisodeTextBlock{
			Block: &publiratypesv1.EpisodeTextBlock_Paragraph{Paragraph: &publiratypesv1.EpisodeTextParagraph{Runs: []*publiratypesv1.EpisodeTextRun{{Text: paragraph}}}},
		})
	}
	return text
}

type episodeTextFixture struct {
	env     *adminDBEnv
	tenant  adminDBTenant
	series  testutil.Series
	episode testutil.Episode
	ctx     context.Context
}

func newEpisodeTextFixture(t *testing.T) *episodeTextFixture {
	t.Helper()
	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	series := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Novel", Published: true})
	return &episodeTextFixture{
		env:     env,
		tenant:  tenant,
		series:  series,
		episode: env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEA0001", Title: "Chapter"}),
		ctx:     testutil.WithBearer(context.Background(), tenant.token()),
	}
}

func (f *episodeTextFixture) update(text *publiratypesv1.EpisodeText) (*publiraadminv1.UpdateEpisodeTextResponse, error) {
	return f.env.seriesClient().UpdateEpisodeText(f.ctx, &publiraadminv1.UpdateEpisodeTextRequest{Tenant: f.tenant.tenantContext(), EpisodeId: f.episode.ID.String(), Text: text})
}

func (f *episodeTextFixture) wantText(t *testing.T, want *publiratypesv1.EpisodeText) {
	t.Helper()
	got, err := f.env.seriesClient().GetEpisodeText(f.ctx, &publiraadminv1.GetEpisodeTextRequest{Tenant: f.tenant.tenantContext(), EpisodeId: f.episode.ID.String()})
	if err != nil {
		t.Fatalf("GetEpisodeText: %v", err)
	}
	if !proto.Equal(got.Text, want) {
		t.Fatalf("stored text = %v, want %v", got.Text, want)
	}
	kind := publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_IMAGES
	if want != nil {
		kind = publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_TEXT
	}
	if got := getDBEpisode(t, f.env, f.tenant, f.series.PublicID, f.episode.PublicID).Episode.BodyKind; got != kind {
		t.Fatalf("GetEpisode body_kind = %v, want %v", got, kind)
	}
	listed, err := f.env.seriesClient().ListEpisodes(f.ctx, &publiraadminv1.ListEpisodesRequest{Tenant: f.tenant.tenantContext(), SeriesId: f.series.ID.String()})
	if err != nil {
		t.Fatalf("ListEpisodes: %v", err)
	}
	if got := listed.Episodes[0].BodyKind; got != kind {
		t.Fatalf("ListEpisodes body_kind = %v, want %v", got, kind)
	}
}

func TestDBUpdateEpisodeTextReplacesAndRemovesTheBody(t *testing.T) {
	t.Parallel()

	f := newEpisodeTextFixture(t)
	f.wantText(t, nil)

	for _, text := range []*publiratypesv1.EpisodeText{novelText("first draft", "second paragraph"), novelText("rewritten")} {
		updated, err := f.update(text)
		if err != nil {
			t.Fatalf("UpdateEpisodeText: %v", err)
		}
		if !proto.Equal(updated.Text, text) {
			t.Fatalf("answered text = %v, want %v", updated.Text, text)
		}
		f.wantText(t, text)
		if got := f.env.countRows(t, "SELECT text_block_count FROM episodes WHERE id = $1", f.episode.ID); got != len(text.Blocks) {
			t.Fatalf("text_block_count = %d, want %d", got, len(text.Blocks))
		}
	}

	if _, err := f.update(nil); err != nil {
		t.Fatalf("UpdateEpisodeText with no text: %v", err)
	}
	f.wantText(t, nil)
	// Taking away what is not there changes nothing, so it is not an entry.
	if _, err := f.update(&publiratypesv1.EpisodeText{}); err != nil {
		t.Fatalf("UpdateEpisodeText with no text again: %v", err)
	}
	if got := f.env.episodeUpdatedEntries(t, f.tenant, f.episode.PublicID); got != 3 {
		t.Errorf("episode_updated entries = %d, want 3", got)
	}
}

func TestDBUpdateEpisodeTextTakesBackAnApprovalOnlyWhenTheTextChanges(t *testing.T) {
	t.Parallel()

	f := newEpisodeTextFixture(t)
	if _, err := f.update(novelText("body")); err != nil {
		t.Fatalf("UpdateEpisodeText: %v", err)
	}
	f.env.setEpisodeReviewRequired(t, f.tenant, true)
	if _, err := f.env.seriesClient().UpdateEpisodePublishSchedule(f.ctx, &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant: f.tenant.tenantContext(), EpisodeId: f.episode.ID.String(), ScheduledAt: time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second).Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	if _, err := f.env.seriesClient().ApproveEpisode(f.ctx, &publiraadminv1.ApproveEpisodeRequest{Tenant: f.tenant.tenantContext(), EpisodeId: f.episode.ID.String()}); err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	for _, save := range []struct {
		text     *publiratypesv1.EpisodeText
		approved int
		entries  int
	}{{novelText("body"), 1, 1}, {novelText("body, edited"), 0, 2}} {
		if _, err := f.update(save.text); err != nil {
			t.Fatalf("UpdateEpisodeText: %v", err)
		}
		if got := f.env.countRows(t, "SELECT count(*) FROM episode_listings WHERE episode_id = $1 AND review_state = 'approved'", f.episode.ID); got != save.approved {
			t.Errorf("approved listings after saving %v = %d, want %d", save.text, got, save.approved)
		}
		if got := f.env.episodeUpdatedEntries(t, f.tenant, f.episode.PublicID); got != save.entries {
			t.Errorf("episode_updated entries after saving %v = %d, want %d", save.text, got, save.entries)
		}
	}
}

func TestDBUpdateEpisodeTextRefusesATextItCannotStore(t *testing.T) {
	t.Parallel()

	f := newEpisodeTextFixture(t)
	_, err := f.update(novelText(""))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateEpisodeText = %v, want invalid_argument", err)
	}
	assertBadRequestField(t, err, "text")
	f.wantText(t, nil)
}

// An episode is made of pages or of text, whichever it was given first.
func TestDBAnEpisodeHasPagesOrTextAndNotBoth(t *testing.T) {
	t.Parallel()

	f := newEpisodeTextFixture(t)
	upload := func() error {
		_, err := f.env.seriesClient().UploadEpisodeImages(f.ctx, &publiraadminv1.UploadEpisodeImagesRequest{
			Tenant:    f.tenant.tenantContext(),
			EpisodeId: f.episode.ID.String(),
			Images:    []*publiraadminv1.EpisodeImageUpload{{Filename: "001.png", ContentType: "image/png", Data: oneByOnePNG}},
		})
		return err
	}
	text := novelText("body")
	if _, err := f.update(text); err != nil {
		t.Fatalf("UpdateEpisodeText: %v", err)
	}
	err := upload()
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || errorInfoReason(t, err) != rpcerrors.ReasonEpisodeHasText {
		t.Fatalf("UploadEpisodeImages on a text = %v, want failed_precondition %s", err, rpcerrors.ReasonEpisodeHasText)
	}
	if got := f.env.countRows(t, "SELECT count(*) FROM episode_images WHERE episode_id = $1", f.episode.ID); got != 0 {
		t.Fatalf("pages after the refused upload = %d, want 0", got)
	}

	if _, err := f.update(nil); err != nil {
		t.Fatalf("UpdateEpisodeText with no text: %v", err)
	}
	if err := upload(); err != nil {
		t.Fatalf("UploadEpisodeImages once the text is gone: %v", err)
	}
	_, err = f.update(text)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || errorInfoReason(t, err) != rpcerrors.ReasonEpisodeHasPages {
		t.Fatalf("UpdateEpisodeText on pages = %v, want failed_precondition %s", err, rpcerrors.ReasonEpisodeHasPages)
	}
	f.wantText(t, nil)
}

// A past time publishes an episode that has a body, and one with neither pages
// nor text only waits.
func TestDBAnEpisodeWithATextIsPublished(t *testing.T) {
	t.Parallel()

	f := newEpisodeTextFixture(t)
	publish := func() string {
		t.Helper()
		resp, err := f.env.seriesClient().UpdateEpisodePublishSchedule(f.ctx, &publiraadminv1.UpdateEpisodePublishScheduleRequest{
			Tenant: f.tenant.tenantContext(), EpisodeId: f.episode.ID.String(), ScheduledAt: "2000-01-01T00:00:00Z",
		})
		if err != nil {
			t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
		}
		return resp.Episode.Status
	}
	if got := publish(); got != testutil.EpisodeStatusScheduled {
		t.Fatalf("status with no body = %q, want scheduled", got)
	}
	if _, err := f.update(novelText("body")); err != nil {
		t.Fatalf("UpdateEpisodeText: %v", err)
	}
	if got := publish(); got != testutil.EpisodeStatusPublished {
		t.Fatalf("status with a text = %q, want published", got)
	}
}

func TestDBEpisodeTextOfAnotherTenantIsNotFound(t *testing.T) {
	t.Parallel()

	f := newEpisodeTextFixture(t)
	other := f.env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	if _, err := f.update(novelText("body")); err != nil {
		t.Fatalf("UpdateEpisodeText: %v", err)
	}
	ctx := testutil.WithBearer(context.Background(), other.token())
	if _, err := f.env.seriesClient().GetEpisodeText(ctx, &publiraadminv1.GetEpisodeTextRequest{Tenant: other.tenantContext(), EpisodeId: f.episode.ID.String()}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("GetEpisodeText = %v, want not_found", err)
	}
	if _, err := f.env.seriesClient().UpdateEpisodeText(ctx, &publiraadminv1.UpdateEpisodeTextRequest{Tenant: other.tenantContext(), EpisodeId: f.episode.ID.String(), Text: novelText("theirs")}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("UpdateEpisodeText = %v, want not_found", err)
	}
	f.wantText(t, novelText("body"))
}
