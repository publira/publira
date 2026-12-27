package publicapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/ageverification"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// paragraphTexts is the text of each paragraph of a body.
func paragraphTexts(text *publiratypesv1.EpisodeText) []string {
	var paragraphs []string
	for _, block := range text.GetBlocks() {
		var paragraph strings.Builder
		for _, run := range block.GetParagraph().GetRuns() {
			paragraph.WriteString(run.Text)
		}
		paragraphs = append(paragraphs, paragraph.String())
	}
	return paragraphs
}

func TestDBGetEpisodeDetailServesATextBodyToWhoMayReadIt(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Novel", Published: true})
	opening, ending := strings.Repeat("a", 60), strings.Repeat("b", 140)
	seedNovel := func(publicID string, price int32) testutil.Episode {
		episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: publicID, Title: publicID, Status: testutil.EpisodeStatusPublished, Price: price})
		env.PG.SeedEpisodeText(t, tenant.ID, episode.ID, opening, ending)
		return episode
	}
	free := seedNovel("EPISODEFRE01", 0)
	paid := seedNovel("EPISODEPAY01", 500)
	buyer := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "buyer@tenant-a.example.com", "Buyer")
	env.PG.SeedPurchase(t, tenant.ID, buyer.ID, paid.ID, 500)
	other := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "other@tenant-a.example.com", "Other")

	guest := context.Background()
	whole := opening + "\n" + ending
	for _, test := range []struct {
		name          string
		ctx           context.Context
		episode       testutil.Episode
		access        publirav1.EpisodeAccess
		text, preview string
	}{
		{"a guest opening a free episode", guest, free, publirav1.EpisodeAccess_EPISODE_ACCESS_FREE, whole, ""},
		{"a guest opening a paid one", guest, paid, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED, "", strings.Repeat("a", 40)},
		{"a member who has not bought it", testutil.WithBearer(guest, tokenFor(t, tenant, other)), paid, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED, "", strings.Repeat("a", 40)},
		{"its buyer", testutil.WithBearer(guest, tokenFor(t, tenant, buyer)), paid, publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED, whole, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			resp, err := env.catalogClient().GetEpisodeDetail(test.ctx, &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: test.episode.PublicID})
			if err != nil {
				t.Fatalf("GetEpisodeDetail: %v", err)
			}
			if resp.Access != test.access {
				t.Fatalf("access = %v, want %v", resp.Access, test.access)
			}
			if got := resp.Episode.BodyKind; got != publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_TEXT {
				t.Errorf("body_kind = %v, want text", got)
			}
			if got := strings.Join(paragraphTexts(resp.Text), "\n"); got != test.text {
				t.Errorf("text = %q, want %q", got, test.text)
			}
			if got := strings.Join(paragraphTexts(resp.PreviewText), "\n"); got != test.preview {
				t.Errorf("preview_text = %q, want %q", got, test.preview)
			}
			if len(resp.Images)+len(resp.PreviewImages) != 0 {
				t.Errorf("a text body came with %d images and %d preview images", len(resp.Images), len(resp.PreviewImages))
			}
		})
	}
}

// An excerpt can be read, unlike a blurred page, so a reader the age rule stops
// is given none of the text even where the episode is free.
func TestDBGetEpisodeDetailKeepsAnAgeRestrictedTextWhole(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Rated Novel", Published: true, AgeRating: ageverification.RatingR18})
	for publicID, price := range map[string]int32{"EPISODEAGE01": 0, "EPISODEAGE02": 500} {
		episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: publicID, Title: publicID, Status: testutil.EpisodeStatusPublished, Price: price})
		env.PG.SeedEpisodeText(t, tenant.ID, episode.ID, strings.Repeat("a", 500))

		resp, err := env.catalogClient().GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: publicID})
		if err != nil {
			t.Fatalf("GetEpisodeDetail %s: %v", publicID, err)
		}
		if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED {
			t.Fatalf("access of %s = %v, want age restricted", publicID, resp.Access)
		}
		if resp.Text != nil || resp.PreviewText != nil {
			t.Errorf("%s answered text %v and preview_text %v, want neither", publicID, resp.Text, resp.PreviewText)
		}
	}
}

func TestDBSaveReadingPositionCountsTheBlocksOfAText(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Novel", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODETXT01", Title: "Chapter", Status: testutil.EpisodeStatusPublished})
	env.PG.SeedEpisodeText(t, tenant.ID, episode.ID, "one", "two", "three")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))

	saved, err := env.episodeReadClient().SaveReadingPosition(ctx, saveReadingPositionRequest(tenant, episode.ID.String(), 2))
	if err != nil {
		t.Fatalf("SaveReadingPosition on the last block: %v", err)
	}
	if saved.Position.PageIndex != 2 || saved.Position.PageCount != 3 {
		t.Fatalf("saved position = %v, want block 2 of 3", saved.Position)
	}
	if got := env.countRows(t, "SELECT count(*) FROM episode_reading_positions WHERE episode_id = $1 AND text_body", episode.ID); got != 1 {
		t.Errorf("positions marked as saved in a text = %d, want 1", got)
	}
	if _, err := env.episodeReadClient().SaveReadingPosition(ctx, saveReadingPositionRequest(tenant, episode.ID.String(), 3)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SaveReadingPosition past the last block = %v, want invalid_argument", err)
	}
}
