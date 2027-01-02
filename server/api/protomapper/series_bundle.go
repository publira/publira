package protomapper

import (
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

// SeriesBundleEpisodes groups the rows ListSeriesBundleEpisodes read by
// bundle, each bundle's episodes in its own order.
func SeriesBundleEpisodes(rows []dbmodels.ListSeriesBundleEpisodesRow) map[uuid.UUID][]*publiratypesv1.Episode {
	episodes := make(map[uuid.UUID][]*publiratypesv1.Episode)
	for _, row := range rows {
		episodes[row.SeriesBundleID] = append(episodes[row.SeriesBundleID], Episode(EpisodeRow{
			ID:         row.ID,
			PublicID:   row.PublicID,
			Title:      row.Title,
			Locale:     row.TitleLocale,
			OrderIndex: row.OrderIndex,
		}))
	}
	return episodes
}
