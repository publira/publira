package protomapper

import (
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

// VolumeCoverCollection is the image server route a volume's cover is
// delivered under, and the directory its objects are filed in.
const VolumeCoverCollection = "volume-covers"

// VolumeEpisodeIDs groups the rows ListVolumeEpisodesByVolumeIDs read by
// volume, each volume's episodes in its own order.
func VolumeEpisodeIDs(rows []dbmodels.ListVolumeEpisodesByVolumeIDsRow) map[uuid.UUID][]uuid.UUID {
	episodes := make(map[uuid.UUID][]uuid.UUID)
	for _, row := range rows {
		episodes[row.VolumeID] = append(episodes[row.VolumeID], row.EpisodeID)
	}
	return episodes
}

// VolumeBookstoreLinks groups the rows ListVolumeBookstoreLinksByVolumeIDs
// read by volume, each volume's links in its own order.
func VolumeBookstoreLinks(rows []dbmodels.ListVolumeBookstoreLinksByVolumeIDsRow) map[uuid.UUID][]*publirattypesv1.BookstoreLink {
	links := make(map[uuid.UUID][]*publirattypesv1.BookstoreLink)
	for _, row := range rows {
		links[row.VolumeID] = append(links[row.VolumeID], &publirattypesv1.BookstoreLink{
			Label: row.Label,
			Url:   row.Url,
		})
	}
	return links
}
