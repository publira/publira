package adminapi

import (
	"errors"
	"testing"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestCreatorCreditFromRowFailsOnAnEpisodeCreditSourceItDoesNotKnow(t *testing.T) {
	if _, err := creatorCreditFromRow(dbmodels.ListCreatorCreditsAscRow{KindRank: 1, Source: "volume"}); !errors.Is(err, protomapper.ErrUnknownCreatorCreditSource) {
		t.Fatalf("err = %v, want ErrUnknownCreatorCreditSource", err)
	}
}

func TestCreatorCreditFromRowLeavesTheSourceOfASeriesCreditUnspecified(t *testing.T) {
	credit, err := creatorCreditFromRow(dbmodels.ListCreatorCreditsAscRow{KindRank: 0})
	if err != nil {
		t.Fatalf("creatorCreditFromRow: %v", err)
	}
	if credit.Source != publirattypesv1.CreatorCreditSource_CREATOR_CREDIT_SOURCE_UNSPECIFIED {
		t.Fatalf("source = %s, want unspecified", credit.Source)
	}
}
