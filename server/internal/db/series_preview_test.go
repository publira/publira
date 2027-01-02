package dbtest

import (
	"regexp"
	"strings"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

var (
	sqlComment = regexp.MustCompile(`(?m)--.*$`)

	previewedRelations = strings.NewReplacer(
		"published_series_surfaces", "series_surfaces",
		"published_episode_surfaces", "episode_surfaces",
		"published_free_episodes", "previewed_free_episodes",
		"open_episode_campaign_prices", "previewed_episode_campaign_prices",
	)
)

// statementOf is query without its comments and its layout.
func statementOf(query string) string {
	return strings.Join(strings.Fields(sqlComment.ReplaceAllString(query, "")), " ")
}

// A preview answers what the page will answer once the series is public, so a
// column, a join, or an order added to a published query belongs in its copy
// in series_preview.sql too.
func TestPreviewedQueriesAreThePublishedOnes(t *testing.T) {
	t.Parallel()

	for name, queries := range map[string]struct{ published, previewed string }{
		"GetSeriesDetail":                        {dbmodels.GetSeriesDetail, dbmodels.GetPreviewedSeriesDetail},
		"GetPublishedSeriesAgeRating":            {dbmodels.GetPublishedSeriesAgeRating, dbmodels.GetPreviewedSeriesAgeRating},
		"GetPublishedEpisodeForTenant":           {dbmodels.GetPublishedEpisodeForTenant, dbmodels.GetPreviewedEpisodeForTenant},
		"ListPublishedEpisodeNeighborsForTenant": {dbmodels.ListPublishedEpisodeNeighborsForTenant, dbmodels.ListPreviewedEpisodeNeighborsForTenant},
		"GetNextPublishedFreeEpisodeForTenant":   {dbmodels.GetNextPublishedFreeEpisodeForTenant, dbmodels.GetNextPreviewedFreeEpisodeForTenant},
		"ListPublishedEpisodeAccessInSeries":     {dbmodels.ListPublishedEpisodeAccessInSeries, dbmodels.ListPreviewedEpisodeAccessInSeries},
		"GetSeriesForRemainderSale":              {dbmodels.GetSeriesForRemainderSale, dbmodels.GetPreviewedSeriesForRemainderSale},
		"ListSeriesRemainderEpisodes":            {dbmodels.ListSeriesRemainderEpisodes, dbmodels.ListPreviewedSeriesRemainderEpisodes},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			if want, got := previewedRelations.Replace(statementOf(queries.published)), statementOf(queries.previewed); got != want {
				t.Fatalf("the previewed copy of %s in db/query/series_preview.sql is\n%s\nwant\n%s", name, got, want)
			}
		})
	}
}
