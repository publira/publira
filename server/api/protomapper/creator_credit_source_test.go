package protomapper

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestCreatorCreditSourceFromStoredMapsEverySource(t *testing.T) {
	for stored, want := range map[string]publirattypesv1.CreatorCreditSource{
		"episode": publirattypesv1.CreatorCreditSource_CREATOR_CREDIT_SOURCE_EPISODE,
		"series":  publirattypesv1.CreatorCreditSource_CREATOR_CREDIT_SOURCE_SERIES,
	} {
		source, err := CreatorCreditSourceFromStored(stored)
		if err != nil {
			t.Fatalf("CreatorCreditSourceFromStored(%q): %v", stored, err)
		}
		if source != want {
			t.Fatalf("CreatorCreditSourceFromStored(%q) = %s, want %s", stored, source, want)
		}
	}
}

func TestCreatorCreditSourceFromStoredFailsOnAValueItDoesNotKnow(t *testing.T) {
	for _, stored := range []string{"", "volume"} {
		if _, err := CreatorCreditSourceFromStored(stored); !errors.Is(err, ErrUnknownCreatorCreditSource) {
			t.Fatalf("CreatorCreditSourceFromStored(%q) err = %v, want ErrUnknownCreatorCreditSource", stored, err)
		}
	}
}

func TestEpisodeCreditsByEpisodeIDFailsOnASourceItDoesNotKnow(t *testing.T) {
	episodeID := uuid.New()
	rows := []dbmodels.ListEpisodeCreatorsByEpisodeIDsRow{
		{EpisodeID: episodeID, PublicID: "creator-1", Name: "Kaoru Ito", Source: "episode"},
		{EpisodeID: episodeID, PublicID: "creator-2", Name: "Yuki Mori", Source: "volume"},
	}
	credits, err := EpisodeCreditsByEpisodeID(HostRelative, rows)
	if !errors.Is(err, ErrUnknownCreatorCreditSource) {
		t.Fatalf("err = %v, want ErrUnknownCreatorCreditSource", err)
	}
	if credits != nil {
		t.Fatalf("credits = %v, want none", credits)
	}
}
