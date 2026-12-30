package protomapper

import (
	"database/sql"
	"errors"
	"testing"

	"github.com/publira/publira/server/internal/commentmode"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestCommentModeRoundTripsEveryMode(t *testing.T) {
	checkRoundTrips(t, publiratypesv1.CommentMode_name, commentmode.Supported, CommentModeToStored, CommentModeFromStored)
}

func TestCommentModeFromStoredRejectsAValueNamingNoMode(t *testing.T) {
	if _, err := CommentModeFromStored("moderated"); !errors.Is(err, commentmode.ErrUnresolved) {
		t.Fatalf("CommentModeFromStored error = %v, want ErrUnresolved", err)
	}
}

func TestCommentModeToStoredRejectsUnspecified(t *testing.T) {
	if _, err := CommentModeToStored(publiratypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED); !errors.Is(err, commentmode.ErrInvalid) {
		t.Fatalf("CommentModeToStored error = %v, want ErrInvalid", err)
	}
}

// The override round trips the same way, with one value the tenant-wide mapper
// has no use for: the series that states nothing.
func TestCommentModeOverrideRoundTripsEveryMode(t *testing.T) {
	fromStored := func(stored string) (publiratypesv1.CommentMode, error) {
		return CommentModeOverrideFromStored(sql.NullString{String: stored, Valid: true})
	}
	checkRoundTrips(t, publiratypesv1.CommentMode_name, commentmode.Supported, statedOverride(CommentModeOverrideToStored), fromStored)
}

func TestCommentModeOverrideReadsNoStoredValueAsUnspecified(t *testing.T) {
	mode, err := CommentModeOverrideFromStored(sql.NullString{})
	if err != nil {
		t.Fatalf("CommentModeOverrideFromStored(NULL): %v", err)
	}
	if mode != publiratypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED {
		t.Fatalf("CommentModeOverrideFromStored(NULL) = %s, want UNSPECIFIED", mode)
	}
}

// UNSPECIFIED is rejected as a tenant setting and stored as no value at all as
// an override: it is the series going back to following its tenant.
func TestCommentModeOverrideStoresUnspecifiedAsNoValue(t *testing.T) {
	stored, err := CommentModeOverrideToStored(publiratypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED)
	if err != nil {
		t.Fatalf("CommentModeOverrideToStored(UNSPECIFIED): %v", err)
	}
	if stored.Valid {
		t.Fatalf("CommentModeOverrideToStored(UNSPECIFIED) = %q, want no value", stored.String)
	}
}

func TestCommentModeOverrideFromStoredRejectsAValueNamingNoMode(t *testing.T) {
	_, err := CommentModeOverrideFromStored(sql.NullString{String: "moderated", Valid: true})
	if !errors.Is(err, commentmode.ErrUnresolved) {
		t.Fatalf("CommentModeOverrideFromStored error = %v, want ErrUnresolved", err)
	}
}
